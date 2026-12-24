---
title: Import and export
description: Move entries in from Bitwarden, 1Password, KeePass, browsers or CSV, and out as plaintext JSON.
---

## Import

Choose **Import entries** from the **Vault** menu after unlocking, or run `wardrune import <path>` in an interactive terminal and enter the master password. The format is detected from the file content:

| Source | Export to use |
| --- | --- |
| Wardrune | Plaintext export (version 1) |
| Bitwarden | Unencrypted JSON, or CSV |
| 1Password | CSV, or 1PUX |
| KeePassXC / KeePass 2 | KeePassXC CSV, or KeePass 2 XML |
| Chrome, Edge, Firefox, Safari | Password CSV export |
| Anything else | UTF-8 CSV with `name,username,password,url,notes` headers, in any order |

CSV supports quoted commas, escaped quotes, multiline fields, and a UTF-8 BOM. Encrypted exports (Bitwarden encrypted JSON, `.kdbx`) can't be read; export unencrypted.

### Preview

Before anything is saved, review the counts by type, skipped rows and reasons, and possible duplicates. Row numbers refer to CSV records (the header is row 1) or item positions in JSON, XML and 1PUX files (starting at 1). Duplicate detection compares the exact name and username, including earlier rows in the file; entries without usernames use an empty username. Duplicates are added too. The preview hides source values.

In the **Vault** menu, choose **Import entries**, enter the export path, and press Enter to preview it. Press `y` to import or Esc to cancel.

![Terminal demo of previewing a sample CSV with three entries and one skipped row, then confirming the import](assets/demos/import-csv.gif)

### How items map

- Items need a name (browser exports without one use the site's host) and either a password or notes.
- Items with passwords become password entries, notes included. Items with only notes become notes.
- Folders, groups, collections, 1Password vaults and tags become tags. Favorites are pinned.
- TOTP seeds go to the password's TOTP field when Wardrune can read them, otherwise into notes.
- Custom fields and extra URLs are added to notes.
- Skipped: cards, identities and other item types, KeePass recycle bin entries, KeePass history and 1Password attachments.
- Wardrune exports keep all four entry types, tags and pins.

Imported entries get new ids and creation times. Existing entries are left unchanged, and the whole import is saved atomically in one write. Canceling, or a failed import, leaves the vault unchanged.

:::caution
Plaintext export files hold every secret unencrypted. Keep them private and delete them once imported.
:::

## Share entries

Send entries to someone else who uses Wardrune, as a signed file that only their vault can open.

1. Each of you runs `wardrune key` and sends the other the line starting `wrk1.`.
2. Each of you runs `wardrune trust <name> <key>` with the other's line. Compare the fingerprint it prints with the one their `wardrune key` shows, in person or on a call.
3. Seal one entry by its exact name, or every entry with a tag:

   ```bash
   wardrune share --to sam --entry github github.wrs
   wardrune share --to sam --tag work --expires 7 work.wrs
   ```

4. They import the file like any other: `wardrune import work.wrs`, or **Import entries** in the **Vault** menu.

Import refuses a bundle that was sealed for a different vault, comes from a key you haven't trusted, has been changed, or is past its `--expires` date. Otherwise you get the usual [preview](#preview). Only the entries' fields travel: password history and attachments stay behind.

## Export

Choose **Export plaintext** from the **Vault** menu, or:

```bash
wardrune export ~/wardrune-export.json
```

This writes plaintext Wardrune JSON for moving to another tool. For backups, use the [encrypted backup](backup.md) instead.
