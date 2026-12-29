//! La sesion SQL de cada consola: una conexion propia por consola, abierta en
//! su primera ejecucion (`ConsoleSessions`).
//!
//! Ejecutar, contar y exportar de una consola corren en ella, en orden: lo que una sentencia
//! deja en la sesion (`SET`, variables, tablas temporales, `USE`, un `BEGIN`)
//! vale para la siguiente. El catalogo, la introspeccion, cancelar y aplicar
//! los cambios del grid siguen en el pool.
//!
//! Si la conexion queda inservible (se perdio, o quedaron filas sin leer), se
//! cierra y la siguiente sentencia abre otra, sin el estado de la anterior.
//! Nunca se repite en silencio una sentencia. `epoch` cuenta esas aperturas y
//! cierres: quien la usa sabe asi que la sesion cambio (`session_lost`).

use std::collections::HashMap;
use std::future::Future;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Si entre dos lecturas de `epoch` se cerro una sesion que existia. La
/// consola empieza cerrada en 0 y cada apertura o cierre suma uno: par es
/// cerrada, impar abierta. Abrir la primera (0 -> 1) no pierde nada; cada
/// cierre, si.
pub fn session_lost(known_epoch: u64, epoch: u64) -> bool {
    epoch / 2 > known_epoch / 2
}

pub struct ConsoleConnection<C> {
    slot: tokio::sync::Mutex<Option<C>>,
    epoch: AtomicU64,
}

impl<C> Default for ConsoleConnection<C> {
    fn default() -> Self {
        Self {
            slot: tokio::sync::Mutex::new(None),
            epoch: AtomicU64::new(0),
        }
    }
}

impl<C> ConsoleConnection<C> {
    /// La conexion para una sentencia, cuando termine la anterior. `open` la
    /// abre si no hay ninguna.
    pub async fn lock<E, F>(&self, open: F) -> Result<ConsoleGuard<'_, C>, E>
    where
        F: AsyncFnOnce() -> Result<C, E>,
    {
        let mut slot = self.slot.lock().await;
        if slot.is_none() {
            *slot = Some(open().await?);
            self.epoch.fetch_add(1, Ordering::Relaxed);
        }
        Ok(ConsoleGuard {
            slot,
            epoch: &self.epoch,
        })
    }

    /// Sube cada vez que se abre o se cierra la conexion.
    pub fn epoch(&self) -> u64 {
        self.epoch.load(Ordering::Relaxed)
    }
}

/// Las sesiones de un conector, por el numero que les da la aplicacion. Cada
/// una se abre al ejecutar y se cierra con su consola; lo que una deja (`SET`,
/// temporales, un `BEGIN`) no lo ve ninguna otra.
pub struct ConsoleSessions<C> {
    sessions: Mutex<HashMap<u64, Arc<ConsoleConnection<C>>>>,
}

impl<C> Default for ConsoleSessions<C> {
    fn default() -> Self {
        Self {
            sessions: Mutex::new(HashMap::new()),
        }
    }
}

impl<C> ConsoleSessions<C> {
    fn lock_sessions(&self) -> std::sync::MutexGuard<'_, HashMap<u64, Arc<ConsoleConnection<C>>>> {
        self.sessions.lock().expect("console sessions poisoned")
    }

    pub fn session(&self, id: u64) -> Arc<ConsoleConnection<C>> {
        Arc::clone(self.lock_sessions().entry(id).or_default())
    }

    /// La sesion si ya existe: preguntar por ella no la abre.
    pub fn existing(&self, id: u64) -> Option<Arc<ConsoleConnection<C>>> {
        self.lock_sessions().get(&id).cloned()
    }

    pub fn epoch(&self, id: u64) -> u64 {
        self.existing(id).map_or(0, |session| session.epoch())
    }

    /// Suelta la sesion. Si una sentencia corre en ella, la conexion se
    /// cierra cuando termine; el servidor revierte lo que quedara abierto.
    pub fn close(&self, id: u64) {
        self.lock_sessions().remove(&id);
    }
}

/// Una sesion abierta de antemano para la proxima consola: abrirla (o tomar
/// una del pool) son varios viajes al servidor, que si no esperaria la primera
/// sentencia de cada una.
///
/// Mientras se abre, su hueco esta tomado: quien la pide espera a esa en vez de
/// abrir otra desde el principio.
pub struct SpareSession<C> {
    slot: Arc<tokio::sync::Mutex<Option<(C, Instant)>>>,
}

impl<C> Default for SpareSession<C> {
    fn default() -> Self {
        Self {
            slot: Arc::new(tokio::sync::Mutex::new(None)),
        }
    }
}

impl<C: Send + 'static> SpareSession<C> {
    /// La que hay lista, si sigue viva: tras un rato quieta (`idle`) la red o el
    /// servidor pudieron cortarla, y `ping` tiene `limit` para contestar.
    pub async fn take_alive<E>(
        &self,
        idle: Duration,
        limit: Duration,
        ping: impl AsyncFnOnce(&mut C) -> Result<(), E>,
    ) -> Option<C> {
        let (mut session, since) = self.slot.lock().await.take()?;
        if since.elapsed() > idle {
            tokio::time::timeout(limit, ping(&mut session))
                .await
                .ok()?
                .ok()?;
        }
        Some(session)
    }

    /// Gasta la que hay lista en un encargo, sin esperar a la que se este
    /// abriendo: para cancelar cuando el servidor no admite otra conexion.
    /// `false` si no habia, fallo o no contesto en `limit`.
    pub async fn spend<T, E>(
        &self,
        limit: Duration,
        send: impl AsyncFnOnce(&mut C) -> Result<T, E>,
    ) -> bool {
        let ready = self.slot.try_lock().ok().and_then(|mut slot| slot.take());
        let Some((mut session, _)) = ready else {
            return false;
        };
        matches!(
            tokio::time::timeout(limit, send(&mut session)).await,
            Ok(Ok(_))
        )
    }

    /// Abre una en segundo plano si no hay, con `limit` para lograrlo. Si falla
    /// se queda sin ella: la consola abrira la suya y dira el error.
    pub fn refill<E>(
        &self,
        limit: Duration,
        open: impl Future<Output = Result<C, E>> + Send + 'static,
    ) {
        // Tomado: ya se esta abriendo.
        let Ok(mut slot) = Arc::clone(&self.slot).try_lock_owned() else {
            return;
        };
        if slot.is_some() {
            return;
        }
        tokio::spawn(async move {
            let opened = tokio::time::timeout(limit, open).await;
            *slot = opened
                .ok()
                .and_then(Result::ok)
                .map(|session| (session, Instant::now()));
        });
    }
}

pub struct ConsoleGuard<'a, C> {
    slot: tokio::sync::MutexGuard<'a, Option<C>>,
    epoch: &'a AtomicU64,
}

impl<C> ConsoleGuard<'_, C> {
    pub fn connection(&mut self) -> &mut C {
        self.slot
            .as_mut()
            .expect("console connection opened in lock")
    }

    /// La conexion no se puede seguir usando: se cierra, y la siguiente
    /// sentencia abre otra.
    pub fn discard(mut self) {
        if self.slot.take().is_some() {
            self.epoch.fetch_add(1, Ordering::Relaxed);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_spare_session_is_handed_out_once_and_only_one_is_opened() {
        let spare = SpareSession::<u8>::default();
        let hour = Duration::from_secs(3600);
        let take = async || {
            spare
                .take_alive(hour, hour, async |_| Ok::<_, ()>(()))
                .await
        };
        assert_eq!(take().await, None);
        spare.refill(hour, async {
            tokio::time::sleep(Duration::from_millis(5)).await;
            Ok::<_, ()>(1)
        });
        spare.refill(hour, async { Ok::<_, ()>(2) });
        // Aun se abre: se espera a esa.
        assert_eq!(take().await, Some(1));
        assert_eq!(take().await, None);
        // Un fallo no la deja a medias: se puede volver a intentar.
        spare.refill(hour, async { Err::<u8, _>(()) });
        assert_eq!(take().await, None);
        spare.refill(hour, async { Ok::<_, ()>(3) });
        assert_eq!(take().await, Some(3));
        // Y la que ya no contesta no se entrega.
        spare.refill(hour, async { Ok::<_, ()>(4) });
        let dead = spare.take_alive(Duration::ZERO, hour, async |_| Err(()));
        assert_eq!(dead.await, None);
        // Una apertura que no contesta no deja el hueco tomado para siempre.
        let soon = Duration::from_millis(5);
        spare.refill(soon, std::future::pending::<Result<u8, ()>>());
        assert!(!spare.spend(hour, async |_| Ok::<_, ()>(())).await);
        assert_eq!(take().await, None);
        spare.refill(hour, async { Ok::<_, ()>(5) });
        tokio::task::yield_now().await;
        assert!(spare.spend(hour, async |_| Ok::<_, ()>(())).await);
        assert_eq!(take().await, None);
    }

    #[tokio::test]
    async fn the_same_connection_serves_every_statement_until_it_is_discarded() {
        let console = ConsoleConnection::<u32>::default();
        let mut opened = 0;
        let mut open = async || -> Result<u32, ()> {
            opened += 1;
            Ok(opened)
        };
        assert_eq!(*console.lock(&mut open).await.unwrap().connection(), 1);
        assert_eq!(*console.lock(&mut open).await.unwrap().connection(), 1);
        assert_eq!(console.epoch(), 1);
        console.lock(&mut open).await.unwrap().discard();
        assert_eq!(console.epoch(), 2);
        assert_eq!(*console.lock(&mut open).await.unwrap().connection(), 2);
        assert_eq!(console.epoch(), 3);
    }

    #[tokio::test]
    async fn opening_the_first_connection_loses_no_session_and_closing_one_does() {
        let console = ConsoleConnection::<u32>::default();
        let open = async || Ok::<_, ()>(1);
        let known = console.epoch();
        console.lock(open).await.unwrap();
        assert!(!session_lost(known, console.epoch()));

        let known = console.epoch();
        console.lock(open).await.unwrap().discard();
        assert!(session_lost(known, console.epoch()));
        console.lock(open).await.unwrap();
        assert!(session_lost(known, console.epoch()));

        // Abierta y perdida dentro de la primera sentencia: esa sesion existio.
        let fresh = ConsoleConnection::<u32>::default();
        fresh.lock(open).await.unwrap().discard();
        assert!(session_lost(0, fresh.epoch()));
    }

    #[tokio::test]
    async fn each_console_keeps_its_own_session_until_it_closes() {
        let sessions = ConsoleSessions::<u32>::default();
        let mut opened = 0;
        let mut open = async || -> Result<u32, ()> {
            opened += 1;
            Ok(opened)
        };
        let (first, second) = (sessions.session(1), sessions.session(2));
        assert_eq!(*first.lock(&mut open).await.unwrap().connection(), 1);
        assert_eq!(*second.lock(&mut open).await.unwrap().connection(), 2);
        let again = sessions.session(1);
        assert_eq!(*again.lock(&mut open).await.unwrap().connection(), 1);

        assert!(sessions.existing(3).is_none());
        sessions.close(1);
        assert_eq!(sessions.epoch(1), 0);
        assert_eq!(sessions.epoch(2), 1);
        let reopened = sessions.session(1);
        assert_eq!(*reopened.lock(&mut open).await.unwrap().connection(), 3);
    }

    #[tokio::test]
    async fn a_connection_that_does_not_open_leaves_the_slot_empty() {
        let console = ConsoleConnection::<u32>::default();
        assert!(console.lock(async || Err::<u32, _>("down")).await.is_err());
        assert_eq!(console.epoch(), 0);
        assert_eq!(
            *console
                .lock(async || Ok::<_, ()>(7))
                .await
                .unwrap()
                .connection(),
            7
        );
    }
}
