use std::{
    fs, io,
    path::Path,
};

const IDENTIFIER: &str = "org.clikka.companion";
const LEGACY_IDENTIFIER: &str = "com.uberclicker.companion";

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
pub use macos::{entry, CredentialEntry};

#[cfg(not(target_os = "macos"))]
pub type CredentialEntry = keyring::Entry;
#[cfg(not(target_os = "macos"))]
pub fn entry(account: &str) -> Result<CredentialEntry, String> {
    keyring::Entry::new(IDENTIFIER, account)
        .map_err(|_| "Operating system credential store is unavailable".into())
}

pub fn migrate(config: &Path) -> io::Result<()> {
    migrate_storage(config, migrate_credential)
}

fn migrate_credential(account: &str) {
    let Ok(destination) = entry(account) else {
        return;
    };
    if !matches!(destination.get_password(), Err(keyring::Error::NoEntry)) {
        return;
    }
    let Ok(legacy) = keyring::Entry::new(LEGACY_IDENTIFIER, account) else {
        return;
    };
    // The OS may require the user's approval to read a legacy item.
    if let Ok(value) = legacy.get_password() {
        let _ = destination.set_password(&value);
    }
}

fn copy_if_missing(source: &Path, destination: &Path) -> io::Result<()> {
    if destination.exists() || !source.is_file() {
        return Ok(());
    }
    fs::create_dir_all(destination.parent().unwrap())?;
    let temporary = destination.with_extension("migration-tmp");
    fs::copy(source, &temporary)?;
    fs::rename(temporary, destination)
}

fn migrate_storage(config: &Path, migrate_credential: impl Fn(&str)) -> io::Result<()> {
    let marker = config.join(".identifier-migrated");
    if marker.exists() {
        return Ok(());
    }
    let legacy = config.with_file_name(LEGACY_IDENTIFIER);
    copy_if_missing(&legacy.join("settings.json"), &config.join("settings.json"))?;

    let mut accounts = vec!["account".to_owned(), "cloud".to_owned()];
    let old_channels = legacy.join("channels");
    match fs::read_dir(old_channels) {
        Ok(files) => {
            for file in files {
                let file = file?;
                let path = file.path();
                let Some(room) = path.file_stem().and_then(|name| name.to_str()) else {
                    continue;
                };
                if path.extension().and_then(|ext| ext.to_str()) != Some("json")
                    || !crate::model::is_hex(room, 32)
                    || !path.is_file()
                {
                    continue;
                }
                copy_if_missing(&path, &config.join("channels").join(file.file_name()))?;
                accounts.push(format!("channel-{room}"));
            }
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }

    fs::create_dir_all(config)?;
    // Record that migration was attempted before reading legacy credentials. A
    // later sign-out must never restore an old account session.
    fs::write(marker, b"")?;
    for account in accounts {
        migrate_credential(&account);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    #[test]
    fn migration_preserves_settings_and_attempts_credentials_only_once() {
        let root = std::env::temp_dir().join(format!("clikka-identifier-{}", std::process::id()));
        let legacy = root.join(LEGACY_IDENTIFIER);
        let current = root.join(IDENTIFIER);
        let room = "a".repeat(32);
        let channel_file = format!("{room}.json");
        fs::create_dir_all(legacy.join("channels")).unwrap();
        fs::write(legacy.join("settings.json"), b"legacy settings").unwrap();
        fs::write(legacy.join("channels").join(&channel_file), b"legacy channel").unwrap();
        fs::write(legacy.join("channels").join("unrelated.json"), b"ignored").unwrap();
        fs::create_dir_all(&current).unwrap();
        fs::write(current.join("settings.json"), b"current settings").unwrap();

        let accounts = RefCell::new(Vec::new());
        migrate_storage(&current, |account| accounts.borrow_mut().push(account.to_owned())).unwrap();
        assert_eq!(fs::read(current.join("settings.json")).unwrap(), b"current settings");
        assert_eq!(fs::read(current.join("channels").join(&channel_file)).unwrap(), b"legacy channel");
        assert!(!current.join("channels").join("unrelated.json").exists());
        assert_eq!(*accounts.borrow(), ["account", "cloud", &format!("channel-{room}")]);

        fs::remove_file(current.join("channels").join(&channel_file)).unwrap();
        migrate_storage(&current, |_| panic!("attempted to read legacy credentials again")).unwrap();
        assert!(!current.join("channels").join(&channel_file).exists());
        fs::remove_dir_all(root).unwrap();
    }
}
