//! Cancelling a running query from elsewhere (the "Cancel" action or Esc).
//!
//! A query can only be interrupted by the server, from another connection
//! (`KILL QUERY <id>` on MySQL/MariaDB, `pg_cancel_backend(pid)` on
//! Postgres), so the driver records the server-side id of the connection
//! running it while it runs. The id is cleared as soon as the query ends:
//! the connection runs the next statement and a late cancel must not
//! interrupt it.

use std::future::Future;
use std::sync::Mutex;
use std::time::Duration;
use tokio::sync::Notify;
use tokio::time::{Instant, timeout_at};

/// How long a stopped `stream_query` keeps reading what was already on its way
/// before giving the connection up.
const STOP_GRACE: Duration = Duration::from_secs(5);

/// Reading the rest of a `stream_query` that has to stop: closing the
/// connection instead would lose the session's open transaction.
#[derive(Debug, Default)]
pub struct StreamStop {
    give_up: Option<Instant>,
    read: u32,
}

/// With a server that sends faster than rows are written there is always one
/// ready, and the stream would keep its thread until the last one.
const ROWS_PER_TURN: u32 = 256;

impl StreamStop {
    pub fn stop(&mut self) {
        self.give_up
            .get_or_insert_with(|| Instant::now() + STOP_GRACE);
    }

    /// Rows no longer go to the sink.
    pub fn is_stopping(&self) -> bool {
        self.give_up.is_some()
    }

    /// The next row; `None` when the server did not stop sending in time.
    pub async fn next<F: Future>(&mut self, row: F) -> Option<F::Output> {
        self.read = self.read.wrapping_add(1);
        if self.read % ROWS_PER_TURN == 0 {
            tokio::task::yield_now().await;
        }
        match self.give_up {
            None => Some(row.await),
            // With rows arriving without a pause, `timeout_at` alone never ends.
            Some(at) if Instant::now() >= at => None,
            Some(at) => timeout_at(at, row).await.ok(),
        }
    }
}

#[derive(Debug, Default)]
pub struct QueryCancel {
    state: Mutex<CancelState>,
    requested: Notify,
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

    /// Called when the query ends, however it ends.
    pub fn end(&self) {
        self.state.lock().expect("query cancel poisoned").backend_id = None;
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
        let mut stop = StreamStop::default();
        assert_eq!(stop.next(async { 1 }).await, Some(1));
        stop.stop();
        assert!(stop.is_stopping());
        assert_eq!(stop.next(async { 2 }).await, Some(2));
        stop.give_up = Some(Instant::now() + Duration::from_millis(20));
        assert_eq!(stop.next(std::future::pending::<()>()).await, None);
        // Rows that keep coming do not extend it.
        stop.stop();
        assert_eq!(stop.next(async { 3 }).await, None);
    }

    #[tokio::test]
    async fn rows_always_ready_leave_turns_to_others() {
        let mut stop = StreamStop::default();
        let turns = std::cell::Cell::new(0);
        let others = async {
            loop {
                turns.set(turns.get() + 1);
                tokio::task::yield_now().await;
            }
        };
        let rows = async {
            for _ in 0..ROWS_PER_TURN * 4 {
                stop.next(async {}).await;
            }
        };
        tokio::select! {
            () = others => {}
            () = rows => {}
        }
        assert!(turns.get() >= 4, "{}", turns.get());
    }

    #[test]
    fn a_late_cancel_never_touches_the_connection_again() {
        let cancel = QueryCancel::default();
        assert!(cancel.begin(42));
        cancel.end();
        assert_eq!(cancel.request(), None);
    }
}
