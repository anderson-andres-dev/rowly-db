//! Many small statements in few round trips. A transaction of thousands of
//! rows spent one round trip per row; both protocols take several statements
//! in one message and answer each on its own, so the statements, the row that
//! failed and how many rows each one touched stay exactly the same.
//!
//! Only statements whose error is the one way to fail travel together: the
//! server stops there by itself. One that must touch exactly one row is judged
//! here, so it goes alone: nothing after it may run before its answer is known
//! (a table without transactions would keep it).

use crate::{TransactionError, TransactionStatement};

/// Under the packet limit (`max_allowed_packet`) even of a server that lowers it
/// to 64 KiB: only a statement that is larger on its own goes over it, as it
/// always did.
const MAX_BATCH_BYTES: usize = 60 * 1024;
/// How much is lost at most when a statement fails early.
const MAX_BATCH_STATEMENTS: usize = 500;

/// Consecutive statements that travel together, starting at `first`.
#[derive(Debug, PartialEq, Eq)]
pub struct TransactionBatch {
    pub first: usize,
    pub len: usize,
    pub sql: String,
}

pub fn transaction_batches(
    statements: &[TransactionStatement],
) -> impl Iterator<Item = TransactionBatch> + '_ {
    let mut first = 0;
    std::iter::from_fn(move || {
        let own = statements.get(first)?;
        let mut sql = own.sql.clone();
        let mut len = 1;
        for next in statements[first + 1..]
            .iter()
            .take(MAX_BATCH_STATEMENTS - 1)
        {
            if own.expect_one_row || next.expect_one_row {
                break;
            }
            if sql.len() + next.sql.len() + 2 > MAX_BATCH_BYTES {
                break;
            }
            if !sql.trim_end().ends_with(';') {
                sql.push(';');
            }
            sql.push('\n');
            sql.push_str(&next.sql);
            len += 1;
        }
        let batch = TransactionBatch { first, len, sql };
        first += len;
        Some(batch)
    })
}

impl TransactionBatch {
    /// Checks what the server answered: `affected`, the rows of each statement
    /// that finished, and the error that stopped it. Returns the total.
    pub fn check(
        &self,
        statements: &[TransactionStatement],
        affected: &[u64],
        error: Option<TransactionError>,
    ) -> Result<u64, TransactionError> {
        let own = &statements[self.first..self.first + self.len];
        for (offset, (statement, rows)) in own.iter().zip(affected).enumerate() {
            if statement.expect_one_row && *rows != 1 {
                return Err(TransactionError::unexpected_rows(
                    self.first + offset,
                    *rows,
                ));
            }
        }
        if let Some(mut error) = error {
            error.statement_index = Some(self.first + affected.len().min(self.len - 1));
            return Err(error);
        }
        // An answer per statement, or it is not known what happened.
        if affected.len() != self.len {
            return Err(TransactionError::unexpected_rows(
                self.first + affected.len().min(self.len - 1),
                0,
            ));
        }
        Ok(affected.iter().sum())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn statements(count: usize, sql: &str, expect_one_row: bool) -> Vec<TransactionStatement> {
        vec![
            TransactionStatement {
                sql: sql.to_string(),
                expect_one_row,
            };
            count
        ]
    }

    #[test]
    fn every_statement_travels_once_and_in_order() {
        let all: Vec<_> = (0..1203)
            .map(|n| TransactionStatement {
                sql: format!("INSERT INTO t VALUES ({n});"),
                expect_one_row: false,
            })
            .collect();
        let batches: Vec<_> = transaction_batches(&all).collect();
        assert_eq!(
            batches.iter().map(|b| b.len).collect::<Vec<_>>(),
            [500, 500, 203]
        );
        assert_eq!(
            batches.iter().map(|b| b.first).collect::<Vec<_>>(),
            [0, 500, 1000]
        );
        let sent: Vec<_> = batches.iter().map(|b| b.sql.as_str()).collect();
        let own: Vec<_> = all.iter().map(|s| s.sql.as_str()).collect();
        assert_eq!(sent.join("\n"), own.join("\n"));
    }

    #[test]
    fn a_batch_stays_under_the_limit_and_a_large_statement_goes_alone() {
        let mut all = statements(3, &"x".repeat(MAX_BATCH_BYTES / 2 - 10), false);
        all.extend(statements(1, &"y".repeat(MAX_BATCH_BYTES * 2), false));
        let lens: Vec<_> = transaction_batches(&all).map(|b| b.len).collect();
        assert_eq!(lens, [2, 1, 1]);
        assert!(transaction_batches(&[]).next().is_none());
    }

    #[test]
    fn a_missing_semicolon_does_not_join_two_statements() {
        let batch = transaction_batches(&statements(2, "DELETE FROM t", false)).next();
        assert_eq!(batch.unwrap().sql, "DELETE FROM t;\nDELETE FROM t");
    }

    #[test]
    fn a_failure_names_its_own_statement() {
        let all = statements(4, "INSERT INTO t VALUES (1);", false);
        let batch = transaction_batches(&all).next().unwrap();
        assert_eq!(batch.check(&all, &[1, 1, 1, 1], None).unwrap(), 4);
        let failed = batch.check(&all, &[1, 1], Some(TransactionError::unexpected_rows(0, 9)));
        assert_eq!(failed.unwrap_err().statement_index, Some(2));
        assert!(batch.check(&all, &[1, 1], None).is_err());
    }

    #[test]
    fn a_statement_that_must_touch_one_row_is_answered_before_the_next_leaves() {
        let mut all = statements(2, "UPDATE t SET a = 1;", true);
        all.extend(statements(3, "INSERT INTO t VALUES (1);", false));
        let batches: Vec<_> = transaction_batches(&all).collect();
        let shape: Vec<_> = batches.iter().map(|b| (b.first, b.len)).collect();
        assert_eq!(shape, [(0, 1), (1, 1), (2, 3)]);
        let gone = batches[1].check(&all, &[0], None).unwrap_err();
        assert_eq!(gone.statement_index, Some(1));
    }
}
