//! Loosely typed access to upstream JSON. Status pages change shape without notice, so
//! parsers read fields the forgiving way the browser would (a missing field is empty, a
//! single object where a list was expected is a list of one) and fail only on the fields
//! that decide health.

use serde_json::Value;

/// JavaScript truthiness.
pub fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

/// A list: arrays as themselves, other truthy values as a list of one, falsy values as empty.
pub fn list(value: &Value) -> Vec<&Value> {
    match value {
        Value::Array(items) => items.iter().collect(),
        other if truthy(other) => vec![other],
        _ => Vec::new(),
    }
}

/// A number written the way JavaScript's `String()` writes it ("41", not "41.0").
pub fn number_string(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e21 {
        format!("{}", n as i64)
    } else {
        format!("{n}")
    }
}

/// `String(value ?? '')`.
pub fn string(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        Value::Number(n) => n.as_f64().map(number_string).unwrap_or_default(),
        Value::Bool(b) => b.to_string(),
        Value::Array(items) => items.iter().map(string).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

/// The first truthy value among the candidates, as a string.
pub fn first_string(values: &[&Value]) -> String {
    values
        .iter()
        .find(|v| truthy(v))
        .map(|v| string(v))
        .unwrap_or_default()
}

/// Provider ids are stored and broadcast, so they are bounded in type and size.
pub fn ident(value: &Value) -> String {
    match value {
        Value::String(_) | Value::Number(_) => crate::text::truncate(&string(value), 64),
        _ => String::new(),
    }
}

/// A finite number (JSON numbers, or strings that hold one).
pub fn number(value: &Value) -> Option<f64> {
    let n = match value {
        Value::Number(n) => n.as_f64()?,
        Value::String(s) => {
            let t = s.trim();
            if t.is_empty() { 0.0 } else { t.parse().ok()? }
        }
        Value::Bool(b) => f64::from(u8::from(*b)),
        Value::Null => 0.0,
        _ => return None,
    };
    n.is_finite().then_some(n)
}

/// A JSON number that is a non-negative safe integer.
pub fn safe_count(value: &Value) -> Option<u64> {
    let n = value.as_f64()?;
    (n.fract() == 0.0 && (0.0..=9_007_199_254_740_991.0).contains(&n)).then_some(n as u64)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn coerces_like_javascript() {
        assert_eq!(string(&json!(41.0)), "41");
        assert_eq!(string(&json!(1.5)), "1.5");
        assert_eq!(string(&Value::Null), "");
        assert_eq!(list(&json!({"a": 1})).len(), 1);
        assert!(list(&json!("")).is_empty());
        assert_eq!(ident(&json!(123)), "123");
        assert_eq!(ident(&json!({"x": 1})), "");
        assert_eq!(number(&json!(" 41.5 ")), Some(41.5));
        assert_eq!(number(&json!("NaN")), None);
        assert_eq!(safe_count(&json!(5)), Some(5));
        assert_eq!(safe_count(&json!(-1)), None);
        assert_eq!(safe_count(&json!("5")), None);
    }
}
