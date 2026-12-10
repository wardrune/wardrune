import { type ReactNode, useEffect, useRef, useState } from "react";
import { Box, type DOMElement, Text, useApp, useBoxMetrics } from "ink";
import { useInput } from "./useInput.js";
import type { Attachment, VaultEntry } from "../types.js";
import {
  CLIPBOARD_CLEAR_DELAY_MS,
  copyToClipboard,
  secretFor,
  writeClipboard,
} from "../clipboard.js";
import { openUrl } from "../opener.js";
import { detailFields, displaySecret } from "../secrets.js";
import { handleOf, linkUrl, siteLabel } from "../sites.js";
import { parseTotp, totpCode } from "../totp.js";
import { Action } from "./Action.js";
import { ActionMenu, type MenuItem } from "./ActionMenu.js";
import { ConfirmAction } from "./ConfirmAction.js";
import { Frame } from "./Frame.js";
import { Clickable, disableMouseTracking, enableMouseTracking } from "./mouse.js";
import { TYPE_LABEL, byName, isPinned, listStatus, visibleWindow } from "./list.js";
import { RatingDot } from "./HealthCheck.js";
import { Field, TextInput } from "./TextInput.js";
import { theme } from "./theme.js";
import { useTerminalSize } from "./useTerminalSize.js";

function DetailRow({ label, value, after }: { label: string; value: string; after?: ReactNode }) {
  return (
    <Box>
      <Box width={12}>
        <Text dimColor>{label}</Text>
      </Box>
      <Text>{value}</Text>
      {after}
    </Box>
  );
}

function TotpRow({ code }: { code: { code: string; secondsLeft: number } }) {
  return (
    <Box>
      <Box width={12}>
        <Text dimColor>code</Text>
      </Box>
      <Text color={theme.accent}>{code.code}</Text>
      <Text dimColor> · {code.secondsLeft}s</Text>
    </Box>
  );
}

function formatSize(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KiB`;
}

/** Ask for a file path; Enter runs `onSubmit`, its error stays on screen. */
function PathPrompt({
  title,
  hint,
  onSubmit,
  onCancel,
}: {
  title: string;
  hint: string;
  onSubmit: (path: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  useInput((_input, key) => {
    if (key.escape && !busy.current) onCancel();
  });
  const submit = async () => {
    if (busy.current) return;
    if (!value.trim()) {
      setError("Path cannot be empty");
      return;
    }
    busy.current = true;
    try {
      await onSubmit(value.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed");
    } finally {
      busy.current = false;
    }
  };
  return (
    <Frame title={title} footer="Enter continue  Esc cancel">
      <Text dimColor>{hint}</Text>
      <Box marginTop={1}>
        <Field label="path" active>
          <TextInput
            value={value}
            onChange={(next) => {
              setValue(next);
              setError(null);
            }}
            focus
            onSubmit={() => void submit()}
          />
        </Field>
      </Box>
      {error ? (
        <Box marginTop={1}>
          <Text color={theme.danger}>✗ {error}</Text>
        </Box>
      ) : null}
    </Frame>
  );
}

type FileMode =
  | { kind: "attach" }
  | { kind: "save"; attachment: Attachment }
  | { kind: "remove"; attachment: Attachment };

/** Replaced passwords, masked like the current one; click or press the number to copy. */
function PasswordHistory({
  entry,
  revealed,
  onCopy,
}: {
  entry: VaultEntry;
  revealed: boolean;
  onCopy: (index: number) => void;
}) {
  const history = entry.passwordHistory ?? [];
  if (history.length === 0) return null;
  return (
    <Box flexDirection="column" marginTop={1}>
      <Text dimColor>previous passwords</Text>
      {history.map((item, index) => (
        <Clickable key={item.replacedAt + String(index)} onClick={() => onCopy(index)}>
          <Box width={12}>
            <Text dimColor> {index + 1}</Text>
          </Box>
          <Text>{displaySecret(item.password, revealed)}</Text>
          <Text dimColor> · replaced {item.replacedAt.slice(0, 10)}</Text>
        </Clickable>
      ))}
    </Box>
  );
}

type BookmarkEntry = Extract<VaultEntry, { type: "bookmark" }>;

/** One row per link; the selected row is what Enter opens and c copies. */
function BookmarkLinks({
  entry,
  selected,
  start,
  end,
  onOpen,
}: {
  entry: BookmarkEntry;
  selected: number;
  /** Visible window into `entry.links` (inclusive start, exclusive end). */
  start: number;
  end: number;
  onOpen: (index: number) => void;
}) {
  if (entry.links.length === 0) {
    return <Text dimColor>No links.</Text>;
  }
  return (
    <Box flexDirection="column">
      {entry.links.slice(start, end).map((line, offset) => {
        const index = start + offset;
        const url = linkUrl(entry.site, line, entry.template);
        const active = index === selected;
        return (
          <Clickable key={index} onClick={() => onOpen(index)}>
            <Text color={active ? theme.accent : undefined}>{active ? "▸ " : "  "}</Text>
            <Box width={24}>
              <Text color={active ? theme.accent : undefined} wrap="truncate-end">
                {handleOf(line)}
              </Text>
            </Box>
            <Text dimColor wrap="truncate-end">
              {url ?? "no URL (needs a site or full link)"}
            </Text>
          </Clickable>
        );
      })}
    </Box>
  );
}

/**
 * One entry, secrets masked until reveal. Mount with `key={entry.id}` so
 * reveal/select/copy state resets when the entry changes.
 */
export function EntryDetail({
  entry: stored,
  notice,
  onBack,
  onEdit,
  onConvert,
  onDelete,
  onHistory,
  onTogglePin,
  onSend,
  sendDisabled,
  onLock,
  onAttach,
  onSaveAttachment,
  onRemoveAttachment,
  secret,
}: {
  entry: VaultEntry;
  /** Error from a Home-level action (e.g. pin) to show under the actions. */
  notice?: string | null;
  onBack: () => void;
  onEdit: () => void;
  /** Notes only: reopen this entry as a bookmark form prefilled from its lines. */
  onConvert?: () => void;
  onDelete: () => void;
  /** Main vault, when the entry has saved versions (TIM-176). */
  onHistory?: () => void;
  onTogglePin: () => void;
  onSend?: () => void;
  /** Why Send to iPhone is off on this OS ("macOS only"); shown dimmed in its place. */
  sendDisabled?: string;
  onLock: () => void;
  /** Seal the file at this path into the entry. */
  onAttach?: (path: string) => Promise<void>;
  /** Write an attachment out in plaintext; resolves to the written path. */
  onSaveAttachment?: (attachmentId: string, path: string) => Promise<string>;
  onRemoveAttachment?: (attachmentId: string) => Promise<void>;
  /** Hidden vault: links open incognito (TIM-197). */
  secret?: boolean;
}) {
  // Links show A–Z; the vault keeps them in the order they were typed.
  const entry: VaultEntry =
    stored.type === "bookmark" ? { ...stored, links: [...stored.links].sort(byName) } : stored;
  const { exit } = useApp();
  const [revealed, setRevealed] = useState(false);
  const [moreFocused, setMoreFocused] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const [linkIndex, setLinkIndex] = useState(0);
  const [fileMode, setFileMode] = useState<FileMode | null>(null);
  const isBookmark = entry.type === "bookmark";
  // ponytail: re-parsed each render; cheap next to the once-a-second tick.
  const totp = entry.type === "password" && entry.totp ? parseTotp(entry.totp) : null;
  const hasTotp = totp !== null;
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!hasTotp) return;
    const timer = setInterval(() => setTick((tick) => tick + 1), 1000);
    return () => clearInterval(timer);
  }, [hasTotp]);

  // Select mode turns terminal mouse tracking off so the terminal's native
  // text selection works on a note body. Cleanup always restores tracking.
  const selecting = selectMode && entry.type === "note";
  useEffect(() => {
    if (!selecting) {
      return;
    }
    disableMouseTracking();
    return () => enableMouseTracking();
  }, [selecting]);

  // A revealed secret hides itself after the clipboard delay; paused while selecting note text.
  useEffect(() => {
    if (!revealed || selecting) return;
    const timer = setTimeout(() => setRevealed(false), CLIPBOARD_CLEAR_DELAY_MS);
    return () => clearTimeout(timer);
  }, [revealed, selecting]);

  const report = (message: string, failed: boolean) => {
    setCopyFailed(failed);
    setCopyStatus(message);
  };

  const selectedUrl = (index: number): string | null =>
    entry.type === "bookmark" && entry.links[index] !== undefined
      ? linkUrl(entry.site, entry.links[index], entry.template)
      : null;

  const openLink = async (index: number) => {
    setLinkIndex(index);
    const url = selectedUrl(index);
    if (!url) {
      report("no URL for this line", true);
      return;
    }
    try {
      await openUrl(url, { incognito: secret });
      report("opened in browser", false);
    } catch (err) {
      report(err instanceof Error ? err.message : "could not open browser", true);
    }
  };

  // Links are not secrets: plain write, no scheduled clear.
  const copyLink = async () => {
    const url = selectedUrl(linkIndex);
    if (!url) {
      report("no URL for this line", true);
      return;
    }
    try {
      await writeClipboard(url);
      report("copied link", false);
    } catch {
      report("clipboard unavailable", true);
    }
  };

  const copySecret = async () => {
    if (entry.type === "bookmark") {
      await copyLink();
      return;
    }
    const { label, value } = secretFor(entry);
    await copyValue(label, value);
  };

  const copyOld = async (index: number) => {
    const item = entry.passwordHistory?.[index];
    if (item) await copyValue(`previous password ${index + 1}`, item.password);
  };

  const copyCode = async () => {
    if (totp) await copyValue("code", totpCode(totp).code);
  };

  const copyValue = async (label: string, value: string) => {
    try {
      await copyToClipboard(value, {
        onCleared: () => {
          setCopyFailed(false);
          setCopyStatus("clipboard cleared");
        },
        onError: () => {
          setCopyFailed(true);
          setCopyStatus("could not clear clipboard");
        },
      });
      setCopyFailed(false);
      setCopyStatus(`copied ${label} · ${CLIPBOARD_CLEAR_DELAY_MS / 1000}s`);
    } catch {
      setCopyFailed(true);
      setCopyStatus("clipboard unavailable");
    }
  };

  const openMenu = () => {
    setMoreFocused(true);
    setMenuOpen(true);
  };

  useInput(
    (input, key) => {
      if (input === "l") {
        onLock();
        return;
      }
      if (input === "q") {
        exit();
        return;
      }
      if (selecting) {
        if (key.escape) {
          setSelectMode(false);
          setRevealed(false);
        }
        return;
      }
      if (key.escape) {
        onBack();
        return;
      }
      if (key.tab) {
        setMoreFocused((focused) => !focused);
        return;
      }
      if (moreFocused && (key.return || input === "\r" || input === "\n")) {
        openMenu();
        return;
      }
      if (input === "c") {
        void copySecret();
        return;
      }
      const oldIndex = Number(input) - 1;
      if (entry.passwordHistory?.[oldIndex]) {
        void copyOld(oldIndex);
        return;
      }
      if (input === "t" && totp) {
        void copyCode();
        return;
      }
      if (isBookmark && entry.type === "bookmark") {
        const count = entry.links.length;
        if (count > 0 && (key.upArrow || key.downArrow)) {
          if (moreFocused) {
            setMoreFocused(false);
            return;
          }
          const step = key.downArrow ? 1 : -1;
          setLinkIndex((index) => (index + step + count) % count);
          return;
        }
        if (key.return || input === "\r" || input === "\n") {
          void openLink(linkIndex);
          return;
        }
      }
      if (input === "r" && !isBookmark) {
        setRevealed((value) => !value);
        return;
      }
      if (input === "e") onEdit();
      if (input === "s" && onSend) onSend();
    },
    { isActive: !menuOpen && !fileMode },
  );

  const revealLabel = revealed ? "Hide" : "Reveal";
  const pinned = isPinned(entry);
  const { rows } = useTerminalSize();
  const linkViewport = useRef<DOMElement>(null);
  const { height: linkHeight } = useBoxMetrics(linkViewport);
  const historyCount = entry.passwordHistory?.length ?? 0;
  const tail = `e edit  ${onSend ? "s send to iPhone  " : sendDisabled ? `s send to iPhone (${sendDisabled})  ` : ""}Tab More  l lock  Esc back  q quit`;
  const footer = selecting
    ? "Esc end selection  l lock  q quit"
    : isBookmark
      ? `↑↓ select  Enter open  c copy link  ${tail}`
      : `c copy (${CLIPBOARD_CLEAR_DELAY_MS / 1000}s)  ${totp ? "t copy code  " : ""}${historyCount ? `1-${historyCount} copy old  ` : ""}r ${revealLabel.toLowerCase()}  ${tail}`;

  const attachments = stored.attachments ?? [];

  if (fileMode?.kind === "attach" && onAttach) {
    return (
      <PathPrompt
        title="Attach file"
        hint="The file is encrypted into the vault. Up to 1 MiB."
        onCancel={() => setFileMode(null)}
        onSubmit={async (path) => {
          await onAttach(path);
          setFileMode(null);
          report("attached", false);
        }}
      />
    );
  }

  if (fileMode?.kind === "save" && onSaveAttachment) {
    const { attachment } = fileMode;
    return (
      <PathPrompt
        title={`Save ${attachment.name}`}
        hint="Writes the file in plain text (owner-only). Existing files are not overwritten."
        onCancel={() => setFileMode(null)}
        onSubmit={async (path) => {
          const written = await onSaveAttachment(attachment.id, path);
          setFileMode(null);
          report(`saved to ${written}`, false);
        }}
      />
    );
  }

  if (fileMode?.kind === "remove" && onRemoveAttachment) {
    const { attachment } = fileMode;
    return (
      <ConfirmAction
        title="Remove attachment"
        label="Remove"
        pendingMessage="Removing…"
        failureMessage="Could not remove attachment"
        onConfirm={async () => {
          await onRemoveAttachment(attachment.id);
          setFileMode(null);
        }}
        onCancel={() => setFileMode(null)}
        onLock={onLock}
      >
        <Text>Remove {attachment.name} from this entry? This cannot be undone.</Text>
      </ConfirmAction>
    );
  }

  if (menuOpen) {
    const items: MenuItem[] = [{ label: pinned ? "Unpin" : "Pin", run: onTogglePin }];
    if (entry.type === "note") {
      if (onConvert) items.push({ label: "Convert to bookmarks", run: onConvert });
      if (revealed) items.push({ label: "Select note text", run: () => setSelectMode(true) });
    }
    if (onAttach) items.push({ label: "Attach file", run: () => setFileMode({ kind: "attach" }) });
    for (const attachment of attachments) {
      if (onSaveAttachment)
        items.push({
          label: `Save ${attachment.name}`,
          run: () => setFileMode({ kind: "save", attachment }),
        });
      if (onRemoveAttachment)
        items.push({
          label: `Remove ${attachment.name}`,
          run: () => setFileMode({ kind: "remove", attachment }),
        });
    }
    if (onHistory) items.push({ label: "Restore version", run: onHistory });
    items.push({ label: "Delete", run: onDelete });
    return (
      <ActionMenu title="More" items={items} onClose={() => setMenuOpen(false)} onLock={onLock} />
    );
  }

  const linkCount = entry.type === "bookmark" ? entry.links.length : 0;
  const boundedLinks = isBookmark && rows !== undefined;
  const linkRows = boundedLinks ? Math.max(1, linkHeight) : linkCount;
  const linkWindow = visibleWindow(linkCount, linkIndex, linkRows);
  const linkStatus =
    linkCount > 0 ? listStatus(linkIndex, linkCount, linkWindow.start, linkWindow.end) : undefined;
  return (
    <Frame title={entry.name} footer={footer} status={linkStatus}>
      <Box marginBottom={1} columnGap={2} flexWrap="wrap" flexShrink={0}>
        {isBookmark ? (
          <Action
            label="Open"
            onClick={() => {
              void openLink(linkIndex);
            }}
          />
        ) : null}
        <Action
          label={isBookmark ? "Copy link" : "Copy"}
          onClick={() => {
            void copySecret();
          }}
        />
        {totp ? (
          <Action
            label="Copy code"
            onClick={() => {
              void copyCode();
            }}
          />
        ) : null}
        {isBookmark ? null : (
          <Action label={revealLabel} onClick={() => setRevealed((value) => !value)} />
        )}
        <Action label="Edit" onClick={onEdit} />
        {onSend ? (
          <Action label="Send to iPhone" onClick={onSend} />
        ) : sendDisabled ? (
          <Text dimColor>Send to iPhone — {sendDisabled}</Text>
        ) : null}
        <Action label="More" variant="ghost" focused={moreFocused} onClick={openMenu} />
        <Action label="Lock" variant="ghost" onClick={onLock} />
      </Box>
      <Text dimColor>
        {TYPE_LABEL[entry.type]}
        {entry.type === "bookmark" ? ` · ${siteLabel(entry.site, entry.template)}` : ""}
        {pinned ? " · pinned" : ""}
      </Text>
      <Box
        ref={linkViewport}
        flexDirection="column"
        marginTop={1}
        flexBasis={boundedLinks ? 0 : undefined}
        flexGrow={boundedLinks ? 1 : undefined}
        overflow={boundedLinks ? "hidden" : undefined}
      >
        {entry.type === "bookmark" ? (
          <BookmarkLinks
            entry={entry}
            selected={linkIndex}
            start={linkWindow.start}
            end={linkWindow.end}
            onOpen={(index) => {
              void openLink(index);
            }}
          />
        ) : (
          <>
            {detailFields(entry, revealed).map((row) => (
              <DetailRow
                key={row.label}
                label={row.label}
                value={row.value}
                after={row.label === "password" ? <RatingDot entry={entry} label /> : null}
              />
            ))}
            {totp ? <TotpRow code={totpCode(totp)} /> : null}
            <PasswordHistory
              entry={entry}
              revealed={revealed}
              onCopy={(index) => {
                void copyOld(index);
              }}
            />
          </>
        )}
      </Box>
      {attachments.length > 0 ? (
        <Box flexDirection="column" marginTop={1} flexShrink={0}>
          {attachments.map((attachment) => (
            <DetailRow
              key={attachment.id}
              label="file"
              value={`${attachment.name} · ${formatSize(attachment.size)}`}
            />
          ))}
        </Box>
      ) : null}
      {selecting ? (
        <Box marginTop={1}>
          <Text dimColor>
            Drag to select note text. Esc hides the note and restores mouse controls.
          </Text>
        </Box>
      ) : null}
      {copyStatus ? (
        <Box marginTop={1}>
          {copyFailed ? (
            <Text color={theme.danger}>{copyStatus}</Text>
          ) : (
            <Text color={theme.success}>{copyStatus}</Text>
          )}
        </Box>
      ) : null}
      {notice ? (
        <Box marginTop={1}>
          <Text color={theme.danger}>✗ {notice}</Text>
        </Box>
      ) : null}
    </Frame>
  );
}
