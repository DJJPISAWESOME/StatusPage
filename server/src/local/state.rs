//! What one poll found, and the alert lifecycle that turns polls into a state people see.
//!
//! A check turns bad only after `fail_after` bad polls in a row (default 2), and good again
//! only after `recover_after` good polls (default 2), so a single dropped packet or slow page
//! never flips the screen. While bad, each poll still updates the reason and severity.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Health {
    Ok,
    Attention,
    Problem,
    /// Not measured: not checked yet, or the check cannot run (missing credentials).
    #[default]
    Unknown,
}

impl Health {
    pub fn as_str(self) -> &'static str {
        match self {
            Health::Ok => "ok",
            Health::Attention => "attention",
            Health::Problem => "problem",
            Health::Unknown => "unknown",
        }
    }
    pub fn bad(self) -> bool {
        matches!(self, Health::Attention | Health::Problem)
    }
}

/// A fact behind the reason: "Battery" = "42 min (87%)".
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Detail {
    pub label: String,
    pub value: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tone: Option<Health>,
}

impl Detail {
    pub fn new(label: impl Into<String>, value: impl Into<String>) -> Self {
        Detail {
            label: label.into(),
            value: value.into(),
            tone: None,
        }
    }
    pub fn tone(mut self, tone: Health) -> Self {
        self.tone = Some(tone);
        self
    }
}

/// One poll's result.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Outcome {
    pub health: Health,
    /// What was found, in a plain sentence: "Answered HTTP 503 in 120 ms."
    pub reason: String,
    /// The sentence for the top of the screen when this is the root cause:
    /// "The Bristol building is on battery power."
    pub headline: Option<String>,
    pub latency_ms: Option<f64>,
    pub cert_days_left: Option<i64>,
    pub details: Vec<Detail>,
    /// A number for the sparkline (latency, or queries per second for dnsdist).
    pub sample: Option<f64>,
    /// Deliberate changes worth one line in the history, not a state ("Resolver B was removed
    /// from the resolvers.").
    pub notes: Vec<String>,
}

impl Outcome {
    pub fn new(health: Health, reason: impl Into<String>) -> Self {
        Outcome {
            health,
            reason: reason.into(),
            ..Outcome::default()
        }
    }
    pub fn headline(mut self, headline: impl Into<String>) -> Self {
        self.headline = Some(headline.into());
        self
    }
    pub fn latency(mut self, ms: f64) -> Self {
        self.latency_ms = Some(ms);
        self.sample = Some(ms);
        self
    }
}

/// The state shown for a check, with the counters that move it.
#[derive(Debug, Clone, Default)]
pub struct Lifecycle {
    /// The state on screen.
    pub state: Health,
    /// When the state on screen began (ms).
    pub since: Option<i64>,
    /// The poll that set or last refreshed the state on screen.
    pub shown: Outcome,
    /// The latest poll, whatever it found.
    pub latest: Option<Outcome>,
    pub checked_at: Option<i64>,
    pub bad_streak: u32,
    pub good_streak: u32,
}

/// A change of the state on screen, for history.
#[derive(Debug, Clone, PartialEq)]
pub struct Transition {
    pub from: Health,
    pub to: Health,
    pub reason: String,
}

impl Lifecycle {
    /// Applies one poll. Returns the transition when the state on screen changed.
    pub fn apply(
        &mut self,
        outcome: Outcome,
        fail_after: u32,
        recover_after: u32,
        now: i64,
    ) -> Option<Transition> {
        let before = self.state;
        self.checked_at = Some(now);
        self.latest = Some(outcome.clone());
        let next = match outcome.health {
            // Not measurable: say so at once; it is not evidence either way.
            Health::Unknown => {
                self.bad_streak = 0;
                self.good_streak = 0;
                Some(Health::Unknown)
            }
            Health::Ok => {
                self.bad_streak = 0;
                self.good_streak += 1;
                // A first good poll is enough to start; leaving a bad state takes a streak.
                (!before.bad() || self.good_streak >= recover_after).then_some(Health::Ok)
            }
            bad => {
                self.good_streak = 0;
                self.bad_streak += 1;
                if before.bad() {
                    // Already bad: follow the latest severity at once.
                    Some(bad)
                } else if self.bad_streak >= fail_after {
                    Some(bad)
                } else {
                    None
                }
            }
        };
        match next {
            Some(state) => {
                self.shown = outcome;
                self.state = state;
            }
            None => {
                // Not confirmed yet: the state on screen stays, with its own reason. Before any
                // state is known, say that the finding is being confirmed.
                if before == Health::Unknown {
                    self.shown = Outcome::new(
                        Health::Unknown,
                        format!("Checking again before reporting: {}", outcome.reason),
                    );
                }
            }
        }
        if self.state != before || self.since.is_none() {
            self.since = Some(now);
        }
        (self.state != before).then(|| Transition {
            from: before,
            to: self.state,
            reason: self.shown.reason.clone(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn poll(l: &mut Lifecycle, health: Health, at: i64) -> Option<Transition> {
        l.apply(
            Outcome::new(health, format!("{health:?} at {at}")),
            2,
            2,
            at,
        )
    }

    #[test]
    fn one_bad_poll_never_flips_the_screen() {
        let mut l = Lifecycle::default();
        assert!(poll(&mut l, Health::Ok, 1).is_some());
        assert_eq!(l.state, Health::Ok);
        assert!(poll(&mut l, Health::Problem, 2).is_none());
        assert_eq!(l.state, Health::Ok);
        assert_eq!(l.shown.reason, "Ok at 1");
        poll(&mut l, Health::Ok, 3);
        assert!(poll(&mut l, Health::Problem, 4).is_none());
        let t = poll(&mut l, Health::Problem, 5).unwrap();
        assert_eq!((t.from, t.to), (Health::Ok, Health::Problem));
        assert_eq!(l.since, Some(5));
    }

    #[test]
    fn recovery_takes_two_good_polls_and_severity_follows_while_bad() {
        let mut l = Lifecycle::default();
        poll(&mut l, Health::Ok, 1);
        poll(&mut l, Health::Attention, 2);
        poll(&mut l, Health::Attention, 3);
        assert_eq!(l.state, Health::Attention);
        poll(&mut l, Health::Problem, 4);
        assert_eq!(l.state, Health::Problem);
        assert!(poll(&mut l, Health::Ok, 5).is_none());
        assert_eq!(l.state, Health::Problem);
        assert_eq!(
            l.shown.reason, "Problem at 4",
            "the bad finding stays until recovery"
        );
        assert!(poll(&mut l, Health::Ok, 6).is_some());
        assert_eq!(l.state, Health::Ok);
        assert_eq!(l.since, Some(6));
    }

    #[test]
    fn a_first_bad_poll_is_confirmed_before_it_is_reported() {
        let mut l = Lifecycle::default();
        assert!(poll(&mut l, Health::Problem, 1).is_none());
        assert_eq!(l.state, Health::Unknown);
        assert!(l.shown.reason.starts_with("Checking again"));
        assert!(poll(&mut l, Health::Problem, 2).is_some());
        assert_eq!(l.state, Health::Problem);
        assert_eq!(l.since, Some(2));
    }

    #[test]
    fn an_unmeasurable_check_is_unknown_at_once() {
        let mut l = Lifecycle::default();
        poll(&mut l, Health::Ok, 1);
        assert!(poll(&mut l, Health::Unknown, 2).is_some());
        assert_eq!(l.state, Health::Unknown);
    }
}
