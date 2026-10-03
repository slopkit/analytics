//! Byte-size helpers + chunk packing (mirrors `chunk.ts`).

pub(crate) fn json_byte_length(value: &serde_json::Value) -> usize {
    serde_json::to_string(value)
        .map(|text| text.len())
        .unwrap_or(0)
}

/// Greedily pack items into batches whose envelope stays under `max_bytes`.
pub(crate) fn pack_chunks<T: Clone>(
    items: &[T],
    max_bytes: usize,
    envelope: impl Fn(&[T]) -> serde_json::Value,
) -> Vec<Vec<T>> {
    let mut chunks = Vec::new();
    let mut current: Vec<T> = Vec::new();
    for item in items {
        let mut next = current.clone();
        next.push(item.clone());
        if json_byte_length(&envelope(&next)) <= max_bytes {
            current = next;
            continue;
        }
        if !current.is_empty() {
            chunks.push(std::mem::take(&mut current));
        }
        current.push(item.clone());
    }
    if !current.is_empty() {
        chunks.push(current);
    }
    chunks
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn packs_under_the_limit() {
        let items: Vec<serde_json::Value> = (0..10)
            .map(|i| json!({"i": i, "pad": "x".repeat(50)}))
            .collect();
        let chunks = pack_chunks(&items, 300, |batch| json!({"batch": batch}));
        assert!(chunks.len() > 1);
        assert_eq!(chunks.iter().map(Vec::len).sum::<usize>(), 10);
        for chunk in &chunks {
            assert!(json_byte_length(&json!({"batch": chunk})) <= 300);
        }
    }
}
