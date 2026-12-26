use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    io::{Cursor, Read},
    time::Duration,
};

const RELEASES: &str = "https://api.github.com/repos/Baralabite/uberclicker/releases";

fn release_url(path: &str) -> Result<String, String> {
    let asset = regex::Regex::new(r"^releases/(1\.0\.0|[0-9]+\.[0-9]+\.[0-9]+-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)/(manifest\.json|thinknode-m5-(?:tx|rx)\.zip|tbeam-supreme-rx\.zip|[A-Za-z0-9_-][A-Za-z0-9_.-]*\.bin)$").unwrap();
    let captures = asset
        .captures(path)
        .filter(|c| c[1].len() <= 31 && path.len() <= 180)
        .ok_or("Invalid firmware release path")?;
    Ok(format!(
        "https://github.com/Baralabite/uberclicker/releases/download/v{}/{}",
        &captures[1], &captures[2]
    ))
}

fn release_entry(release: &Value) -> Option<Value> {
    if release["draft"] != false || release["prerelease"] != true {
        return None;
    }
    let version = release["tag_name"].as_str()?.strip_prefix('v')?;
    release_url(&format!("releases/{version}/manifest.json")).ok()?;
    let assets = release["assets"].as_array()?;
    let mut entries = Vec::new();
    for (board, role, name) in [
        ("thinknode_m5", "configurable", "manifest.json"),
        ("thinknode_m5", "tx", "thinknode-m5-tx.zip"),
        ("thinknode_m5", "rx", "thinknode-m5-rx.zip"),
        ("tbeam_supreme_sx1262", "rx", "tbeam-supreme-rx.zip"),
    ] {
        let Some(hash) = assets
            .iter()
            .find(|a| a["name"] == name && a["state"] == "uploaded")
            .and_then(|a| a["digest"].as_str())
            .and_then(|digest| digest.strip_prefix("sha256:"))
        else {
            continue;
        };
        if hash.len() != 64
            || !hash
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        {
            continue;
        }
        let mut entry = json!({"board": board, "version": version, "channel": "prerelease", "firmwareRole": role,
            "publishedAt": release["published_at"], "releaseUrl": release["html_url"]});
        entry[if role == "configurable" {
            "manifestSha256"
        } else {
            "packageSha256"
        }] = json!(hash);
        entries.push(entry);
    }
    if entries.is_empty() {
        None
    } else {
        Some(json!(entries))
    }
}

// Extract only the manifest and its images, never source archives or filesystem paths.
fn unpack_package(raw: Vec<u8>, expected_hash: &str) -> Result<Vec<u8>, String> {
    if format!("{:x}", Sha256::digest(&raw)) != expected_hash {
        return Err("Firmware package SHA-256 mismatch".into());
    }
    let mut archive = zip::ZipArchive::new(Cursor::new(raw)).map_err(|e| e.to_string())?;
    fn read(archive: &mut zip::ZipArchive<Cursor<Vec<u8>>>, name: &str) -> Result<Vec<u8>, String> {
        let file = archive.by_name(name).map_err(|e| e.to_string())?;
        let mut bytes = Vec::new();
        file.take(4 * 1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        if bytes.len() > 4 * 1024 * 1024 {
            return Err("Firmware image exceeds maximum size".into());
        }
        Ok(bytes)
    }
    let manifest: Value =
        serde_json::from_slice(&read(&mut archive, "manifest.json")?).map_err(|e| e.to_string())?;
    let images = manifest["images"]
        .as_array()
        .filter(|images| (3..=8).contains(&images.len()))
        .ok_or("Invalid package images")?;
    let mut files = serde_json::Map::new();
    let mut size = 0;
    for image in images {
        let name = image["file"].as_str().ok_or("Invalid package image name")?;
        let bytes = read(&mut archive, name)?;
        size += bytes.len();
        if size > 4 * 1024 * 1024 {
            return Err("Firmware images exceed flash size".into());
        }
        files.insert(name.into(), json!(bytes));
    }
    serde_json::to_vec(&json!({"manifest": manifest, "images": files})).map_err(|e| e.to_string())
}

async fn download(client: &reqwest::Client, url: &str, limit: usize) -> Result<Vec<u8>, String> {
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Firmware download failed: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("Firmware download failed ({}). Check your connection; GitHub rate limits may require waiting before retrying.", response.status()));
    }
    if response
        .content_length()
        .is_some_and(|size| size > limit as u64)
    {
        return Err("Firmware download exceeds maximum size".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        if bytes.len() + chunk.len() > limit {
            return Err("Firmware download exceeds maximum size".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn firmware_download(
    app: tauri::AppHandle,
    path: String,
    expected_sha256: Option<String>,
) -> Result<Vec<u8>, String> {
    // WebKit cannot fetch binaries from the tauri:// scheme. Only expose the
    // optional firmware assets, never arbitrary filesystem or webview paths.
    if let Some(file) = path.strip_prefix("local-tx/") {
        if !matches!(file, "manifest.json" | "bootloader.bin" | "partitions.bin" | "boot_app0.bin" | "firmware.bin") {
            return Err("Invalid local firmware path".into());
        }
        return app.asset_resolver()
            .get(format!("installer/local-tx/{file}"))
            .map(|asset| asset.bytes)
            .ok_or_else(|| format!("Missing bundled firmware file: {file}"));
    }
    let client = reqwest::Client::builder()
        .user_agent("Clikka-Desktop")
        .timeout(Duration::from_secs(90))
        .https_only(true)
        .redirect(reqwest::redirect::Policy::limited(5))
        .build()
        .map_err(|e| e.to_string())?;
    if path != "releases/index.json" {
        let url = release_url(&path)?;
        if path.ends_with(".zip") {
            let hash = expected_sha256.ok_or("Missing firmware package hash")?;
            // Role archives include source; extracted flash images remain limited to 4 MB.
            let raw = download(&client, &url, 96 * 1024 * 1024).await?;
            return tokio::task::spawn_blocking(move || unpack_package(raw, &hash))
                .await
                .map_err(|e| e.to_string())?;
        }
        return download(&client, &url, 4 * 1024 * 1024).await;
    }
    // GitHub supplies the manifest digest; the shared installer verifies it before opening USB.
    let mut entries = Vec::new();
    for page in 1.. {
        let raw = download(
            &client,
            &format!("{RELEASES}?per_page=100&page={page}"),
            4 * 1024 * 1024,
        )
        .await?;
        let releases: Vec<Value> =
            serde_json::from_slice(&raw).map_err(|_| "Invalid GitHub release index")?;
        for release in &releases {
            if let Some(Value::Array(variants)) = release_entry(release) {
                entries.extend(variants);
            }
        }
        if releases.len() < 100 {
            break;
        }
    }
    entries.sort_by(|a, b| b["publishedAt"].as_str().cmp(&a["publishedAt"].as_str()));
    serde_json::to_vec(&json!({"indexVersion": 1, "releases": entries})).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn downloads_only_published_firmware_paths() {
        for path in [
            "releases/1.0.0/manifest.json",
            "releases/0.1.0-ci.42.1/manifest.json",
            "releases/0.1.0-ci.42.1/boot_app0.bin",
            "releases/0.1.0-ci.42.1/thinknode-m5-tx.zip",
            "releases/0.1.0-ci.42.1/thinknode-m5-rx.zip",
            "releases/0.1.0-ci.42.1/tbeam-supreme-rx.zip",
        ] {
            assert!(release_url(path)
                .unwrap()
                .starts_with("https://github.com/Baralabite/uberclicker/releases/download/v"));
        }
        for path in [
            "https://evil.test/a.bin",
            "releases/../secret.bin",
            "releases/0.1.0-test/../../a.bin",
            "releases/0.1.0-test/a.bin?redirect=evil",
            "releases/0.1.0-test/a.bin#fragment",
            "releases/0.1.0-test/%2e%2e.bin",
            "releases/0.1.0-test/firmware-source.zip",
            "releases/0.1.0-test/tbeam-supreme-tx.zip",
        ] {
            assert!(release_url(path).is_err(), "{path}");
        }
    }
    #[test]
    fn index_excludes_desktop_drafts_stable_and_unverified_assets() {
        let release = json!({"tag_name":"v0.1.0-ci.42.1", "draft":false, "prerelease":true,
            "assets":[{"name":"manifest.json", "state":"uploaded", "digest":format!("sha256:{}", "a".repeat(64))}]});
        assert_eq!(
            release_entry(&release).unwrap()[0]["version"],
            "0.1.0-ci.42.1"
        );
        for (key, value) in [
            ("draft", json!(true)),
            ("prerelease", json!(false)),
            ("tag_name", json!("companion-build-42")),
            ("tag_name", json!("v1.0.1")),
            ("assets", json!([])),
            (
                "assets",
                json!([{"name":"manifest.json", "state":"uploaded", "digest":null}]),
            ),
        ] {
            let mut bad = release.clone();
            bad[key] = value;
            assert!(release_entry(&bad).is_none());
        }
    }
    #[test]
    fn index_includes_only_hashed_role_packages() {
        let release = json!({"tag_name":"v0.1.0-ci.42.1", "draft":false, "prerelease":true,
            "assets":[{"name":"thinknode-m5-tx.zip", "state":"uploaded", "digest":format!("sha256:{}", "a".repeat(64))},
            {"name":"tbeam-supreme-rx.zip", "state":"uploaded", "digest":format!("sha256:{}", "b".repeat(64))},
            {"name":"thinknode-m5-rx.zip", "state":"uploaded", "digest":null}]});
        let entries = release_entry(&release).unwrap();
        assert_eq!(entries.as_array().unwrap().len(), 2);
        assert_eq!(entries[0]["board"], "thinknode_m5");
        assert_eq!(entries[1]["board"], "tbeam_supreme_sx1262");
        assert_eq!(entries[1]["firmwareRole"], "rx");
        assert_eq!(entries[1]["packageSha256"], "b".repeat(64));
        assert_eq!(entries[0]["firmwareRole"], "tx");
        assert_eq!(entries[0]["packageSha256"], "a".repeat(64));
    }

    #[test]
    fn packages_verify_hash_and_extract_only_flash_files() {
        use std::io::Write;
        let mut archive = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let manifest = json!({"images":[{"file":"bootloader.bin"},{"file":"partitions.bin"},{"file":"firmware.bin"}]});
        for (name, data) in [
            ("manifest.json", serde_json::to_vec(&manifest).unwrap()),
            ("bootloader.bin", vec![1]),
            ("partitions.bin", vec![2]),
            ("firmware.bin", vec![3]),
            ("firmware-source.zip", vec![4]),
        ] {
            archive
                .start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            archive.write_all(&data).unwrap();
        }
        let raw = archive.finish().unwrap().into_inner();
        let hash = format!("{:x}", Sha256::digest(&raw));
        let bundle: Value =
            serde_json::from_slice(&unpack_package(raw.clone(), &hash).unwrap()).unwrap();
        assert_eq!(bundle["manifest"], manifest);
        assert_eq!(bundle["images"]["firmware.bin"], json!([3]));
        assert_eq!(bundle["images"].as_object().unwrap().len(), 3);
        assert!(unpack_package(raw, &"0".repeat(64))
            .unwrap_err()
            .contains("SHA-256"));
    }
}
