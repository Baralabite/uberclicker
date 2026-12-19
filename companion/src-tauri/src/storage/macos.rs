use super::IDENTIFIER;
use keyring::{Entry, Error, Result};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, io, sync::Mutex};

const VAULT_ACCOUNT: &str = "credentials-v1";
static VAULT: Mutex<Option<Vault>> = Mutex::new(None);

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Vault {
    // A null entry records a removed credential and prevents restoring an older value.
    entries: BTreeMap<String, Option<String>>,
}

impl Vault {
    fn get(
        &mut self,
        account: &str,
        read_previous: impl FnOnce() -> Result<String>,
        persist: impl FnOnce(&Self) -> Result<()>,
    ) -> Result<String> {
        if let Some(saved) = self.entries.get(account) {
            return saved.clone().ok_or(Error::NoEntry);
        }
        match read_previous() {
            Ok(value) => {
                self.update(account, Some(value.clone()), persist)?;
                Ok(value)
            }
            Err(Error::NoEntry) => {
                self.entries.insert(account.to_owned(), None);
                Err(Error::NoEntry)
            }
            Err(error) => Err(error),
        }
    }

    fn update(
        &mut self,
        account: &str,
        value: Option<String>,
        persist: impl FnOnce(&Self) -> Result<()>,
    ) -> Result<()> {
        let mut next = self.clone();
        next.entries.insert(account.to_owned(), value);
        persist(&next)?;
        *self = next;
        Ok(())
    }
}

fn persist(vault: &Vault, item: &Entry) -> Result<()> {
    let value = serde_json::to_string(vault)
        .map_err(|_| Error::Invalid("credential vault".into(), "could not encode".into()))?;
    item.set_password(&value)
}

fn with_vault<T>(operation: impl FnOnce(&mut Vault, &Entry) -> Result<T>) -> Result<T> {
    // Serialize reads and writes, and unlock the shared entry once per app session.
    let mut cache = VAULT.lock().map_err(|_| {
        Error::NoStorageAccess(Box::new(io::Error::other("Credential store unavailable")))
    })?;
    let item = Entry::new(IDENTIFIER, VAULT_ACCOUNT)?;
    if cache.is_none() {
        let vault = match item.get_password() {
            Ok(value) => serde_json::from_str(&value).map_err(|_| {
                Error::Invalid("credential vault".into(), "invalid saved data".into())
            })?,
            Err(Error::NoEntry) => Vault::default(),
            Err(error) => return Err(error),
        };
        *cache = Some(vault);
    }
    operation(cache.as_mut().expect("credential vault loaded"), &item)
}

pub struct CredentialEntry {
    account: String,
}

pub fn entry(account: &str) -> std::result::Result<CredentialEntry, String> {
    if account.is_empty() {
        return Err("Invalid credential account".into());
    }
    Ok(CredentialEntry {
        account: account.into(),
    })
}

impl CredentialEntry {
    pub fn get_password(&self) -> Result<String> {
        with_vault(|vault, item| {
            vault.get(
                &self.account,
                || Entry::new(IDENTIFIER, &self.account)?.get_password(),
                |next| persist(next, item),
            )
        })
    }

    pub fn set_password(&self, password: &str) -> Result<()> {
        with_vault(|vault, item| {
            vault.update(&self.account, Some(password.into()), |next| {
                persist(next, item)
            })
        })
    }

    pub fn delete_credential(&self) -> Result<()> {
        with_vault(|vault, item| vault.update(&self.account, None, |next| persist(next, item)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrates_each_previous_credential_once_and_preserves_all_entries() {
        let mut vault = Vault::default();
        let mut saved = String::new();
        for account in ["account", "cloud", "channel-example"] {
            assert_eq!(
                vault
                    .get(
                        account,
                        || Ok(format!("{account}-value")),
                        |next| {
                            saved = serde_json::to_string(next).unwrap();
                            Ok(())
                        }
                    )
                    .unwrap(),
                format!("{account}-value"),
            );
        }
        let mut restored: Vault = serde_json::from_str(&saved).unwrap();
        for account in ["account", "cloud", "channel-example"] {
            assert_eq!(
                restored
                    .get(
                        account,
                        || panic!("read previous credential again"),
                        |_| { panic!("wrote unchanged credential") }
                    )
                    .unwrap(),
                format!("{account}-value")
            );
        }
        restored
            .update("account", Some("new-session".into()), |next| {
                saved = serde_json::to_string(next).unwrap();
                Ok(())
            })
            .unwrap();
        assert_eq!(restored.entries["cloud"].as_deref(), Some("cloud-value"));
        assert_eq!(
            restored.entries["channel-example"].as_deref(),
            Some("channel-example-value")
        );
        restored
            .update("account", None, |next| {
                saved = serde_json::to_string(next).unwrap();
                Ok(())
            })
            .unwrap();
        let mut restored: Vault = serde_json::from_str(&saved).unwrap();
        assert!(matches!(
            restored.get(
                "account",
                || panic!("restored deleted session"),
                |_| { panic!("wrote unchanged credential") }
            ),
            Err(Error::NoEntry)
        ));
        assert_eq!(
            restored.entries["channel-example"].as_deref(),
            Some("channel-example-value")
        );
    }

    #[test]
    fn migration_and_updates_are_retriable_after_failed_persistence() {
        let mut vault = Vault::default();
        let failure = || Error::NoStorageAccess(Box::new(io::Error::other("locked")));
        assert!(vault
            .get("account", || Ok("old-session".into()), |_| Err(failure()))
            .is_err());
        assert!(!vault.entries.contains_key("account"));
        assert_eq!(
            vault
                .get("account", || Ok("old-session".into()), |_| Ok(()))
                .unwrap(),
            "old-session"
        );
        assert!(vault
            .update("account", Some("new-session".into()), |_| Err(failure()))
            .is_err());
        assert!(vault.update("account", None, |_| Err(failure())).is_err());
        assert_eq!(vault.entries["account"].as_deref(), Some("old-session"));
    }

    #[test]
    fn missing_or_denied_previous_credentials_do_not_create_a_keychain_item() {
        let mut vault = Vault::default();
        assert!(matches!(
            vault.get(
                "cloud",
                || Err(Error::NoEntry),
                |_| panic!("created unused vault")
            ),
            Err(Error::NoEntry)
        ));
        assert!(matches!(
            vault.get(
                "cloud",
                || panic!("looked up absent item again"),
                |_| panic!("wrote unused vault")
            ),
            Err(Error::NoEntry)
        ));
        assert!(vault
            .get(
                "account",
                || Err(Error::NoStorageAccess(Box::new(io::Error::other("denied")))),
                |_| panic!("created unused vault")
            )
            .is_err());
        assert!(!vault.entries.contains_key("account"));
    }
}
