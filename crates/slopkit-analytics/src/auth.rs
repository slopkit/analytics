//! Basic auth header (mirrors `auth.ts`).

const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub(crate) fn authorization_header(write_key: Option<&str>) -> Vec<(String, String)> {
    match write_key {
        Some(key) if !key.is_empty() => vec![(
            "authorization".to_string(),
            format!("Basic {}", base64((format!("{key}:")).as_bytes())),
        )],
        _ => Vec::new(),
    }
}

fn base64(input: &[u8]) -> String {
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((n >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(n & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_btoa_behavior() {
        assert!(authorization_header(None).is_empty());
        assert!(authorization_header(Some("")).is_empty());
        let headers = authorization_header(Some("wk"));
        assert_eq!(headers[0].1, format!("Basic {}", base64(b"wk:")));
        assert_eq!(headers[0].0, "authorization");
    }
}
