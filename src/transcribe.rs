use reqwest::multipart;

pub async fn transcribe_audio(api_key: &str, audio_bytes: &[u8]) -> Result<String, String> {
    transcribe_audio_with_mime(api_key, audio_bytes, "audio.ogg", "audio/ogg").await
}

/// Whisper upload with a caller-chosen file name and MIME type (browser `MediaRecorder` sends webm/mp4).
pub async fn transcribe_audio_with_mime(
    api_key: &str,
    audio_bytes: &[u8],
    file_name: &str,
    mime_type: &str,
) -> Result<String, String> {
    let client = reqwest::Client::new();

    let part = multipart::Part::bytes(audio_bytes.to_vec())
        .file_name(file_name.to_string())
        .mime_str(mime_type)
        .map_err(|e| e.to_string())?;

    let form = multipart::Form::new()
        .text("model", "whisper-1")
        .part("file", part);

    let resp = client
        .post("https://api.openai.com/v1/audio/transcriptions")
        .header("Authorization", format!("Bearer {api_key}"))
        .multipart(form)
        .send()
        .await
        .map_err(|e| format!("Whisper API request failed: {e}"))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Whisper API error HTTP {status}: {body}"));
    }

    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse Whisper response: {e}"))?;

    body.get("text")
        .and_then(|t| t.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| "Whisper response missing 'text' field".into())
}

/// Gemini transcription through `generateContent` with inline audio. The key travels in the
/// `x-goog-api-key` header so it never lands in a URL that a proxy or log could capture.
pub async fn transcribe_audio_gemini(
    gemini_key: &str,
    model: &str,
    audio_bytes: &[u8],
    mime_type: &str,
) -> Result<String, String> {
    use base64::Engine as _;
    let model = model.trim().trim_start_matches("models/");
    if model.is_empty()
        || !model
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-._".contains(c))
    {
        return Err("Gemini transcription model id is invalid".into());
    }
    let body = serde_json::json!({
        "contents": [{
            "parts": [
                { "text": "Transcribe the spoken audio verbatim. Output only the spoken words, or an empty string if silent." },
                { "inlineData": {
                    "mimeType": mime_type,
                    "data": base64::engine::general_purpose::STANDARD.encode(audio_bytes),
                } }
            ]
        }]
    });
    let url =
        format!("https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent");
    let resp = reqwest::Client::new()
        .post(url)
        .header("x-goog-api-key", gemini_key)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Gemini transcription request failed: {e}"))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Gemini transcription error HTTP {status}: {}",
            text.chars().take(300).collect::<String>()
        ));
    }
    let value: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse Gemini transcription response: {e}"))?;
    Ok(value
        .pointer("/candidates/0/content/parts/0/text")
        .and_then(|t| t.as_str())
        .unwrap_or("")
        .trim()
        .to_string())
}

#[cfg(test)]
mod tests {
    #[test]
    fn test_transcribe_module_exists() {
        // Basic smoke test that the module compiles
    }
}
