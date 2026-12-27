//! Real accounts with real ed25519 signatures. Nothing here mocks an authorization.

use super::std;
use ed25519_dalek::{Signer as _, SigningKey};
use soroban_sdk::{
    testutils::{Ledger as _, MockAuthInvoke},
    token::TokenClient,
    xdr::{self, Limits, WriteXdr},
    Address, Env, TryFromVal,
};
use std::{cell::Cell, rc::Rc, vec::Vec};

/// A classic Stellar account (G...). It holds tokens in trustlines.
pub struct Account {
    key: SigningKey,
    pub address: Address,
    nonce: Cell<i64>,
}

fn account_id(address: &Address) -> xdr::AccountId {
    match address.into() {
        xdr::ScAddress::Account(id) => id,
        _ => panic!("not an account"),
    }
}

fn add(e: &Env, key: xdr::LedgerKey, data: xdr::LedgerEntryData) {
    let entry = xdr::LedgerEntry {
        last_modified_ledger_seq: 0,
        data,
        ext: xdr::LedgerEntryExt::V0,
    };
    e.host()
        .add_ledger_entry(&Rc::new(key), &Rc::new(entry), None)
        .unwrap();
}

impl Account {
    /// `seed` picks the key. The account starts with `balance` of every token.
    pub fn new(e: &Env, seed: u8, tokens: &[&Address], balance: i128) -> Self {
        let key = SigningKey::from_bytes(&[seed; 32]);
        let public = xdr::Uint256(key.verifying_key().to_bytes());
        let id = xdr::AccountId(xdr::PublicKey::PublicKeyTypeEd25519(public));
        add(
            e,
            xdr::LedgerKey::Account(xdr::LedgerKeyAccount {
                account_id: id.clone(),
            }),
            xdr::LedgerEntryData::Account(xdr::AccountEntry {
                account_id: id.clone(),
                balance: 1_000_000_000,
                seq_num: xdr::SequenceNumber(1),
                num_sub_entries: tokens.len() as u32,
                inflation_dest: None,
                flags: 0,
                home_domain: Default::default(),
                thresholds: xdr::Thresholds([1, 0, 0, 0]),
                signers: Default::default(),
                ext: xdr::AccountEntryExt::V0,
            }),
        );
        for token in tokens {
            // The asset contract's name is "code:issuer".
            let name = TokenClient::new(e, token).name();
            let mut buf = [0u8; 60];
            assert_eq!(name.len(), 60);
            name.copy_into_slice(&mut buf);
            let issuer = Address::from_str(e, std::str::from_utf8(&buf[4..]).unwrap());
            let asset = xdr::TrustLineAsset::CreditAlphanum4(xdr::AlphaNum4 {
                asset_code: xdr::AssetCode4(*b"aaa\0"),
                issuer: account_id(&issuer),
            });
            add(
                e,
                xdr::LedgerKey::Trustline(xdr::LedgerKeyTrustLine {
                    account_id: id.clone(),
                    asset: asset.clone(),
                }),
                xdr::LedgerEntryData::Trustline(xdr::TrustLineEntry {
                    account_id: id.clone(),
                    asset,
                    balance: balance as i64,
                    limit: i64::MAX,
                    flags: xdr::TrustLineFlags::AuthorizedFlag as u32,
                    ext: xdr::TrustLineEntryExt::V0,
                }),
            );
        }
        let sc = xdr::ScVal::Address(xdr::ScAddress::Account(id));
        Account {
            key,
            address: Address::try_from_val(e, &sc).unwrap(),
            nonce: Cell::new(1),
        }
    }

    /// Signs exactly this tree of calls, as a wallet does.
    pub fn sign(&self, e: &Env, call: &MockAuthInvoke) -> xdr::SorobanAuthorizationEntry {
        let invocation: xdr::SorobanAuthorizedInvocation = call.into();
        let nonce = self.nonce.replace(self.nonce.get() + 1);
        let expiry = e.ledger().sequence() + 100;
        let payload =
            xdr::HashIdPreimage::SorobanAuthorization(xdr::HashIdPreimageSorobanAuthorization {
                network_id: xdr::Hash(e.ledger().get().network_id),
                nonce,
                signature_expiration_ledger: expiry,
                invocation: invocation.clone(),
            });
        let bytes = payload.to_xdr(Limits::none()).unwrap();
        let hash = e
            .crypto()
            .sha256(&soroban_sdk::Bytes::from_slice(e, &bytes))
            .to_array();
        let field = |name: &str, bytes: Vec<u8>| xdr::ScMapEntry {
            key: xdr::ScVal::Symbol(name.try_into().unwrap()),
            val: xdr::ScVal::Bytes(bytes.try_into().unwrap()),
        };
        let signature = xdr::ScVal::Map(Some(xdr::ScMap(
            std::vec![
                field("public_key", self.key.verifying_key().to_bytes().to_vec()),
                field("signature", self.key.sign(&hash).to_bytes().to_vec()),
            ]
            .try_into()
            .unwrap(),
        )));
        xdr::SorobanAuthorizationEntry {
            credentials: xdr::SorobanCredentials::Address(xdr::SorobanAddressCredentials {
                address: xdr::ScAddress::Account(account_id(&self.address)),
                nonce,
                signature_expiration_ledger: expiry,
                signature: xdr::ScVal::Vec(Some(xdr::ScVec(
                    std::vec![signature].try_into().unwrap(),
                ))),
            }),
            root_invocation: invocation,
        }
    }
}
