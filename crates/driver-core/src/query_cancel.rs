//! Cancelling a running query from elsewhere (the "Cancel" action or Esc).
//!
//! A query can only be interrupted by the server, from another connection
//! (`KILL QUERY <id>` on MySQL/MariaDB, `pg_cancel_backend(pid)` on
//! Postgres), so the driver records the server-side id of the connection
//! running it while it runs. The id is cleared as soon as the query ends:
//! the connection runs the next statement and a late cancel must not
//! interrupt it.

use std::future::{Future, poll_fn};
use std::pin::pin;
use std::sync::Mutex;
use std::task::Poll;
use std::time::Duration;
use tokio::sync::{Mutex as AsyncMutex, MutexGuard, Notify};
use tokio::time::{Instant, timeout, timeout_at};

/// How long a stopped `stream_query` keeps reading what was already on its way
/// before giving the connection up.
const STOP_GRACE: Duration = Duration::from_secs(5);

/// Reading the rest of a `stream_query` that has to stop: closing the
/// connection instead would lose the session's open transaction.
#[derive(Debug)]
pub struct StreamStop {
    grace: Duration,
    give_up: Option<Instant>,
    read: u32,
}

/// With a server that sends faster than rows are written there is always one
/// ready, and the stream would keep its thread until the last one.
const ROWS_PER_TURN: u32 = 256;

impl StreamStop {
    /// `in_session`: whether the connection has to outlive the stream. One of
    /// its own is closed at once.
    pub fn new(in_session: bool) -> Self {
        Self {
            grace: if in_session {
                STOP_GRACE
            } else {
                Duration::ZERO
            },
            give_up: None,
            read: 0,
        }
    }

    pub fn stop(&mut self) {
        self.give_up
            .get_or_insert_with(|| Instant::now() + self.grace);
    }

    /// Asks the server to stop, without waiting for it longer than for the rows.
    pub async fn in_time<F: Future>(asking: F) {
        let _ = timeout(STOP_GRACE, asking).await;
    }

    /// Rows no longer go to the sink.
    pub fn is_stopping(&self) -> bool {
        self.give_up.is_some()
    }

    /// The next row; `None` when the server did not stop sending in time,
    /// counted from the cancel and not from the row that follows it: with the
    /// server gone, there is none.
    pub async fn next<F: Future>(&mut self, cancel: &QueryCancel, row: F) -> Option<F::Output> {
        self.read = self.read.wrapping_add(1);
        if self.read % ROWS_PER_TURN == 0 {
            tokio::task::yield_now().await;
        }
        // With rows arriving without a pause, waiting alone never times out.
        if self.give_up.is_some_and(|at| Instant::now() >= at) {
            return None;
        }
        // Almost every row is already here: waiting costs only when it is not.
        let mut row = pin!(row);
        if let Poll::Ready(row) = poll_fn(|cx| Poll::Ready(row.as_mut().poll(cx))).await {
            return Some(row);
        }
        if self.give_up.is_none() {
            tokio::select! {
                biased;
                row = &mut row => return Some(row),
                () = cancel.requested.notified() => self.stop(),
            }
        }
        let at = self.give_up?;
        timeout_at(at, row).await.ok()
    }
}

#[derive(Debug, Default)]
pub struct QueryCancel {
    state: Mutex<CancelState>,
    requested: Notify,
    /// Held while the interruption is being sent: `end` waits for it.
    sending: AsyncMutex<()>,
}

/// The connection to interrupt. While it lives, that connection does not run
/// the next statement.
pub struct Interrupt<'a> {
    pub backend_id: u64,
    _sending: MutexGuard<'a, ()>,
}

#[derive(Debug, Default)]
struct CancelState {
    backend_id: Option<u64>,
    requested: bool,
}

impl QueryCancel {
    /// Called by the driver once it knows which connection runs the query.
    /// `false` when a cancel arrived first (while waiting for a connection):
    /// then the query must not start.
    pub fn begin(&self, backend_id: u64) -> bool {
        let mut state = self.state.lock().expect("query cancel poisoned");
        if state.requested {
            return false;
        }
        state.backend_id = Some(backend_id);
        true
    }

    /// Called when the query ends, however it ends. An interruption already on
    /// its way is waited for: it would hit the next statement. `false` when it
    /// did not finish in time and the connection must not be used again.
    pub async fn end(&self) -> bool {
        let sending = timeout(STOP_GRACE, self.sending.lock()).await;
        self.state.lock().expect("query cancel poisoned").backend_id = None;
        sending.is_ok()
    }

    /// Right before sending the interruption: the connection, if the query is
    /// still running there.
    pub async fn interrupt(&self) -> Option<Interrupt<'_>> {
        let sending = self.sending.lock().await;
        let backend_id = self
            .state
            .lock()
            .expect("query cancel poisoned")
            .backend_id?;
        Some(Interrupt {
            backend_id,
            _sending: sending,
        })
    }

    /// Marks the query as cancelled and returns the connection to
    /// interrupt, if it's running right now.
    pub fn request(&self) -> Option<u64> {
        let mut state = self.state.lock().expect("query cancel poisoned");
        state.requested = true;
        self.requested.notify_one();
        state.backend_id
    }

    /// `turn`, or `None` if a cancel arrives first: another statement of the
    /// same session can take as long as it likes. Only for what can be dropped
    /// halfway, never for a statement.
    pub async fn unless_requested<F: Future>(&self, turn: F) -> Option<F::Output> {
        tokio::select! {
            biased;
            () = self.requested.notified() => None,
            output = turn => Some(output),
        }
    }

    pub fn is_requested(&self) -> bool {
        self.state.lock().expect("query cancel poisoned").requested
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cancel_while_running_returns_the_connection_to_interrupt() {
        let cancel = QueryCancel::default();
        assert!(cancel.begin(42));
        assert_eq!(cancel.request(), Some(42));
        assert!(cancel.is_requested());
    }

    #[test]
    fn a_cancel_before_starting_keeps_the_query_from_running() {
        let cancel = QueryCancel::default();
        assert_eq!(cancel.request(), None);
        assert!(!cancel.begin(42));
    }

    #[tokio::test]
    async fn a_cancel_ends_the_wait_for_the_session() {
        let cancel = QueryCancel::default();
        assert_eq!(cancel.unless_requested(async { 1 }).await, Some(1));
        let (waited, _) = tokio::join!(
            cancel.unless_requested(std::future::pending::<()>()),
            async { cancel.request() }
        );
        assert_eq!(waited, None);
    }

    #[tokio::test]
    async fn a_stopped_stream_reads_the_rest_only_for_a_while() {
        let mut stop = StreamStop::new(true);
        let cancel = QueryCancel::default();
        assert_eq!(stop.next(&cancel, async { 1 }).await, Some(1));
        stop.stop();
        assert!(stop.is_stopping());
        assert_eq!(stop.next(&cancel, async { 2 }).await, Some(2));
        stop.give_up = Some(Instant::now() + Duration::from_millis(20));
        assert_eq!(stop.next(&cancel, std::future::pending::<()>()).await, None);
        // Rows that keep coming do not extend it.
        stop.stop();
        assert_eq!(stop.next(&cancel, async { 3 }).await, None);
    }

    #[tokio::test(start_paused = true)]
    async fn a_cancel_starts_the_time_limit_without_waiting_for_a_row() {
        let cancel = QueryCancel::default();
        let mut stop = StreamStop::new(true);
        let (row, _) = tokio::join!(stop.next(&cancel, std::future::pending::<()>()), async {
            cancel.request()
        });
        assert_eq!(row, None);
        assert!(stop.is_stopping());
    }

    #[tokio::test]
    async fn a_connection_of_its_own_reads_nothing_after_stopping() {
        let cancel = QueryCancel::default();
        let mut stop = StreamStop::new(false);
        assert_eq!(stop.next(&cancel, async { 1 }).await, Some(1));
        stop.stop();
        assert_eq!(stop.next(&cancel, async { 2 }).await, None);
    }

    #[tokio::test(start_paused = true)]
    async fn the_connection_waits_for_an_interruption_on_its_way() {
        let cancel = QueryCancel::default();
        assert!(cancel.begin(42));
        cancel.request();
        let sending = cancel.interrupt().await.expect("sigue corriendo");
        assert_eq!(sending.backend_id, 42);
        let sent = async {
            tokio::time::sleep(Duration::from_secs(1)).await;
            drop(sending);
            Instant::now()
        };
        let ended = async { (cancel.end().await, Instant::now()) };
        let (sent, (settled, ended)) = tokio::join!(sent, ended);
        assert!(settled && ended >= sent);
        assert!(cancel.interrupt().await.is_none());

        // Una que no termina de enviarse: la conexion no se reutiliza.
        let cancel = QueryCancel::default();
        cancel.begin(7);
        let _stuck = cancel.interrupt().await;
        assert!(!cancel.end().await);
    }

    #[tokio::test]
    async fn rows_always_ready_leave_turns_to_others() {
        let cancel = QueryCancel::default();
        let mut stop = StreamStop::new(true);
        let turns = std::cell::Cell::new(0);
        let others = async {
            loop {
                turns.set(turns.get() + 1);
                tokio::task::yield_now().await;
            }
        };
        let rows = async {
            for _ in 0..ROWS_PER_TURN * 4 {
                stop.next(&cancel, async {}).await;
            }
        };
        tokio::select! {
            () = others => {}
            () = rows => {}
        }
        assert!(turns.get() >= 4, "{}", turns.get());
    }

    #[tokio::test]
    async fn a_late_cancel_never_touches_the_connection_again() {
        let cancel = QueryCancel::default();
        assert!(cancel.begin(42));
        cancel.end().await;
        assert_eq!(cancel.request(), None);
    }
}
