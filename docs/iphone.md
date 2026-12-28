---
title: iPhone
description: Send passwords and bookmarks to Wardrune on iPhone over local Wi-Fi.
---

Wardrune for iPhone receives passwords and bookmarks from the Mac TUI, one at a time or all at once. Type the iPhone’s eight-digit receive code on the Mac, then scan a single QR with the iPhone. Both devices use the same local Wi-Fi network. The exchange runs directly between your devices, with no internet or backend service needed.

## Install the companion apps

You'll need a Mac with macOS 14 or later, an iPhone with iOS 17 or later and a device passcode, and a version of Xcode that supports your iPhone. The iPhone app builds from source, so [clone the repo](getting-started.md#from-source) and run `npm ci` in it to install the desktop dependencies.

1. Create `apple/Local.xcconfig` (git-ignored) with your own bundle identifier, for example `WARDRUNE_BUNDLE_ID = com.yourname.wardrune`. The project's placeholder, `com.example.wardrune`, can't be signed, and device builds stop with an error until you set one. Set it here rather than in the target settings: the AutoFill extension (`<id>.autofill`), App Group (`group.<id>`) and shared keychain group (`<id>.shared`) all derive from it. Keep the same ID across checkouts, or the phone gets a second, empty app.
2. Open `apple/Wardrune.xcodeproj` in Xcode. Select the **Wardrune iPhone** scheme and your connected iPhone. In **Signing & Capabilities**, select your Apple development team for both the **Wardrune iPhone** and **Wardrune AutoFill** targets.
3. Run the iPhone scheme from Xcode. Follow the prompts for Developer Mode and developer trust if required.
4. Build the **Wardrune QR Display** scheme with **My Mac** selected. In Xcode's Products group, reveal **Wardrune QR Display.app** in Finder and copy it to `~/Applications` or `/Applications`. The TUI looks in those locations in that order.

## Transfer a password

1. On iPhone, unlock Wardrune and tap **Receive from Mac**. An eight-digit code appears and the two-minute timer starts.
2. In the unlocked Mac TUI, open the password or bookmark and press `s` or select **Send to iPhone**. Type the eight digits and press Enter to show the QR.
3. On iPhone, tap **Scan QR** and point the camera at that Mac window. The first transfer may request Camera and Local Network permissions. Review the login and tap **Add** before the timer expires.
4. Open the saved login on iPhone and tap **Copy password**. The clipboard item stays on the iPhone and expires after 30 seconds. You can also copy the username.

Scan the QR directly from your Mac. The QR contains the encrypted login and the fingerprint of the Mac’s temporary TLS certificate. The Mac checks the eight-digit code inside that pinned TLS connection and releases the random decryption key once. Closing the Mac window or locking Wardrune ends that transfer. If the phone reports a connection error, check that both devices are on the same Wi-Fi network and that Wardrune has Local Network access in Settings.

Wardrune preserves the name, username, password, URL, and tags. A transfer adds a new entry, or replaces a saved one with the same name and username. The total JSON size of those fields must fit within 512 UTF-8 bytes. Removing the iPhone passcode deletes the device-only vault key, so passwords saved to the iPhone vault become inaccessible.

## Send all passwords

In the Mac TUI's Vault menu, choose **Send all to iPhone**. It sends every password and bookmark in the vault you have open, in one transfer, with the same receive code and QR as a single entry. The QR carries only the entry count. The encrypted batch (up to 1 MiB) follows the key over the same pinned TLS connection.

The iPhone shows how many entries are new and how many are updated, then tap **Add**. Each entry carries its Mac id, so sending again updates those entries in place instead of adding copies. An entry sent one at a time before is matched once by name and username. Sending is one-way: entries you remove on the Mac stay on the iPhone, and entries only on the iPhone are left alone.

## Remove all from iPhone

At the bottom of the list, **Remove all from this iPhone** asks for confirmation, then deletes every password and bookmark on the phone and clears its AutoFill suggestions. Entries stay on the Mac. **Send all to iPhone** puts them back.

## Fill passwords with AutoFill

Turn on Wardrune under **Settings → General → AutoFill & Passwords** (on older iOS, **Settings → Passwords → Password Options**), then unlock the Wardrune app once. Login fields in Safari and apps then suggest saved passwords whose URL matches the site, including its subdomains. Choosing one asks for Face ID or the passcode, the same device-only key the app uses. iOS gets only the site, username and an entry id for its suggestions; the password leaves the encrypted vault only when you pick it. Removing a password in the app removes its suggestion. Bookmarks, and logins without a URL, aren't suggested, though logins without a URL can still be picked from the full list.

The first unlock after updating moves the vault into the storage shared with the AutoFill extension. Open the app once after updating, before using AutoFill.

## Transfer a bookmark

Bookmarks are links, not secrets, so they travel the same way and show unmasked in their own **Bookmarks** section on iPhone. The Mac resolves every handle to its http(s) URL before sending; tap a link on iPhone to open it in the browser. Bookmarks can't be edited on iPhone. One transfer holds 512 bytes, which caps the number of links: the Mac says so before asking for the code, so split a large bookmark to send it.

## Verify on a Mac and iPhone

Run `npm run ci` and `swift test --package-path apple` for the automated checks. For the hardware check, use a disposable login and keep both devices on a Wi-Fi network with internet access disabled.

- Complete the one-scan transfer and add the login. Relaunch and unlock the iPhone app to verify persistence and clipboard copy.
- Try an incorrect code, then generate a QR with the correct code and confirm the import succeeds.
- Leave a fresh QR visible until it expires and verify its window closes. Start a new receive session and scan a screenshot of the old QR to check rejection.
- Deny each iPhone permission and follow the app’s message to grant access. Verify that locking or backgrounding the iPhone clears a pending import.
