import AuthenticationServices
import Foundation

/// iOS AutoFill rule: only saved logins with a password. Bookmarks have nothing to fill, and
/// hidden-list entries never reach AutoFill, since the extension can't know whether that list is open.
func autoFillEntries(_ entries: [MobileEntry]) -> [MobileEntry] {
    entries.filter { $0.fields.secret != true && !$0.fields.isBookmark && !$0.fields.password.isEmpty }
}

/// The lowercased host of an entry URL; a bare `example.com` counts as https.
func autoFillDomain(_ url: String) -> String? {
    let trimmed = url.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return nil }
    let full = trimmed.contains("://") ? trimmed : "https://" + trimmed
    guard let host = URLComponents(string: full)?.host?.lowercased(), !host.isEmpty else { return nil }
    return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
}

/// True when the entry's site is the requested one or a parent of it (`github.com` fills on `gist.github.com`).
func autoFillMatches(_ entry: MobileEntry, _ services: [ASCredentialServiceIdentifier]) -> Bool {
    guard let domain = autoFillDomain(entry.fields.url) else { return false }
    return services.contains { service in
        guard let host = autoFillDomain(service.identifier) else { return false }
        return host == domain || host.hasSuffix("." + domain)
    }
}

/// Suggestions for the QuickType bar: site, username and entry id only, never the password.
func autoFillIdentities(_ entries: [MobileEntry]) -> [ASPasswordCredentialIdentity] {
    autoFillEntries(entries).compactMap { entry in
        guard let domain = autoFillDomain(entry.fields.url) else { return nil }
        return ASPasswordCredentialIdentity(
            serviceIdentifier: ASCredentialServiceIdentifier(identifier: domain, type: .domain),
            user: entry.fields.username, recordIdentifier: entry.id.uuidString
        )
    }
}

/// Replaces every AutoFill suggestion, so a removed password disappears from AutoFill too.
/// A no-op until Wardrune is turned on under Settings → Passwords → Password Options.
func syncAutoFill(_ entries: [MobileEntry]) {
    let identities = autoFillIdentities(entries)
    Task.detached {
        let store = ASCredentialIdentityStore.shared
        guard await store.state().isEnabled else { return }
        try? await store.replaceCredentialIdentities(identities)
    }
}
