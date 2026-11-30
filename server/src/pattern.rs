//! Regular expressions with the browser's ASCII meaning of `\b`, `\w` and `\d`. The keyword
//! lists (places, vendors, breaking-news words) were written for that meaning; Rust's
//! Unicode classes would treat "São" or "Zürich" differently.

use regex::Regex;

/// Compiles a pattern written for JavaScript (without lookaround) as an ASCII-class regex.
pub fn js(pattern: &str, case_insensitive: bool) -> Regex {
    let mut out = String::with_capacity(pattern.len() + 16);
    if case_insensitive {
        out.push_str("(?i)");
    }
    let mut chars = pattern.chars().peekable();
    let mut in_class = false;
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('b') if !in_class => out.push_str(r"(?-u:\b)"),
                Some('w') => out.push_str(if in_class {
                    "0-9A-Za-z_"
                } else {
                    "[0-9A-Za-z_]"
                }),
                Some('d') => out.push_str(if in_class { "0-9" } else { "[0-9]" }),
                Some(other) => {
                    out.push('\\');
                    out.push(other);
                }
                None => out.push('\\'),
            }
            continue;
        }
        match c {
            '[' if !in_class => in_class = true,
            ']' if in_class => in_class = false,
            _ => {}
        }
        out.push(c);
    }
    Regex::new(&out).unwrap_or_else(|e| panic!("invalid pattern {pattern:?}: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn word_classes_are_ascii() {
        assert!(js(r"\bpaulo\b", true).is_match("São Paulo"));
        assert!(js(r"^[\w-]+$", false).is_match("event-1_x"));
        assert!(!js(r"^\w+$", false).is_match("é"));
        assert!(js(r"\d{3}", false).is_match("503"));
    }
}
