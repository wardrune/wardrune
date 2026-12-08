import { useMemo, useRef, useState } from "react";
import { Box, Text } from "ink";
import { useInput } from "./useInput.js";
import {
  DEFAULT_PASSWORD_CHARSET,
  DEFAULT_PASSWORD_LENGTH,
  cyclePasswordCharset,
  cyclePasswordLength,
  generatePassword,
  type PasswordCharset,
} from "../password.js";
import {
  SITES,
  cycleSiteChoice,
  linesToLinks,
  parseTemplate,
  siteLabel,
  type SiteKey,
} from "../sites.js";
import { parseAgentMethods, parseAgentPaths, parseAgentReturns } from "../agentBroker.js";
import { parseExpiry } from "../health.js";
import { formatTags, parseTags } from "../tags.js";
import { parseTotp } from "../totp.js";
import type { EntryFields, EntryType } from "../types.js";
import { Action } from "./Action.js";
import { Busy, Frame } from "./Frame.js";
import { fitRows, wrappedLines } from "./list.js";
import { Field, TextInput } from "./TextInput.js";
import { theme } from "./theme.js";
import { useTerminalSize } from "./useTerminalSize.js";

const ENTRY_TYPES: EntryType[] = ["password", "apiKey", "note", "bookmark"];

/**
 * Fixed rows around the form fields: header, rule, content gap, fields gap, rule.
 * The footer, locked type line, other fields, hint, error and busy rows are added per render.
 */
const FORM_CHROME_ROWS = 7;

const TOTP_WARNING =
  "2FA codes here sit in the same vault as the password, so one leak gives away both. Use an authenticator app on your phone instead, especially for important accounts.";

const LIMITS_HINT =
  "Agent Broker limits for agent-tagged entries. Blank allows any. Methods like GET POST; paths like /user /repos/me/* (* one segment, ** any); returns: reply fields like access_token kept as short-lived credentials.";

const EXPIRES_HINT =
  "Optional date the key stops working, like 2027-03-31. Home warns 14 days ahead.";

const TYPE_LABEL: Record<EntryType, string> = {
  password: "password",
  apiKey: "api key",
  note: "note",
  bookmark: "bookmarks",
};

type FieldName =
  | "type"
  | "name"
  | "username"
  | "password"
  | "length"
  | "charset"
  | "url"
  | "totp"
  | "key"
  | "expires"
  | "body"
  | "notes"
  | "site"
  | "template"
  | "links"
  | "tags"
  | "methods"
  | "paths"
  | "returns";

function fieldsForType(type: EntryType, lockType: boolean, site: SiteKey): FieldName[] {
  const rest: FieldName[] =
    type === "password"
      ? [
          "name",
          "username",
          "password",
          "length",
          "charset",
          "url",
          "totp",
          "notes",
          "tags",
          "methods",
          "paths",
          "returns",
        ]
      : type === "apiKey"
        ? ["name", "key", "url", "expires", "tags", "methods", "paths", "returns"]
        : type === "bookmark"
          ? ["name", "site", ...(site === "other" ? (["template"] as const) : []), "links", "tags"]
          : ["name", "body", "tags"];
  return lockType ? rest : ["type", ...rest];
}

function emptyValues(type: EntryType): Record<string, string> {
  if (type === "password") {
    return { name: "", username: "", password: "", url: "", totp: "", notes: "", tags: "" };
  }
  if (type === "apiKey") {
    return { name: "", key: "", url: "", expires: "", tags: "" };
  }
  if (type === "bookmark") {
    return { name: "", template: "", links: "", tags: "" };
  }
  return { name: "", body: "", tags: "" };
}

function valuesFromInitial(initial: EntryFields): Record<string, string> {
  const tags = formatTags(initial.tags);
  // Agent Broker limits (TIM-177); blank means any method / any path.
  const limits = {
    methods: initial.agentMethods?.join(" ") ?? "",
    paths: initial.agentPaths?.join(" ") ?? "",
    returns: initial.agentReturns?.join(" ") ?? "",
  };
  if (initial.type === "password") {
    return {
      ...limits,
      name: initial.name,
      username: initial.username,
      password: initial.password,
      notes: initial.notes ?? "",
      url: initial.url,
      totp: initial.totp ?? "",
      tags,
    };
  }
  if (initial.type === "apiKey") {
    return {
      ...limits,
      name: initial.name,
      key: initial.key,
      url: initial.url,
      expires: initial.expiresAt ?? "",
      tags,
    };
  }
  if (initial.type === "bookmark") {
    return {
      name: initial.name,
      template: initial.template ?? "",
      links: initial.links.join("\n"),
      tags,
    };
  }
  return {
    name: initial.name,
    body: initial.body,
    tags,
  };
}

function withTags(fields: EntryFields, values: Record<string, string>): EntryFields {
  const tags = parseTags(values.tags ?? "");
  return tags.length > 0 ? { ...fields, tags } : fields;
}

/** Password and API key entries: add the Agent Broker limits (TIM-177), or the field's error. */
function withLimits(
  fields: EntryFields,
  values: Record<string, string>,
): EntryFields | { error: string; field: FieldName } {
  const methods = parseAgentMethods(values.methods ?? "");
  if (typeof methods === "string") return { error: methods, field: "methods" };
  const paths = parseAgentPaths(values.paths ?? "");
  if (typeof paths === "string") return { error: paths, field: "paths" };
  const returns = parseAgentReturns(values.returns ?? "");
  if (typeof returns === "string") return { error: returns, field: "returns" };
  return {
    ...fields,
    ...(methods.length > 0 ? { agentMethods: methods } : {}),
    ...(paths.length > 0 ? { agentPaths: paths } : {}),
    ...(returns.length > 0 ? { agentReturns: returns } : {}),
  };
}

function buildFields(
  type: EntryType,
  values: Record<string, string>,
  site: SiteKey,
): EntryFields | { error: string; field: FieldName } {
  const name = (values.name ?? "").trim();
  if (!name) {
    return { error: "Name is required", field: "name" };
  }
  if (type === "password") {
    if (!values.password) {
      return { error: "Password is required", field: "password" };
    }
    const totp = (values.totp ?? "").trim();
    if (totp && !parseTotp(totp)) {
      return { error: "TOTP must be a base32 secret or an otpauth://totp/ URI", field: "totp" };
    }
    return withLimits(
      withTags(
        {
          type: "password",
          name,
          username: (values.username ?? "").trim(),
          password: values.password ?? "",
          ...(values.notes ? { notes: values.notes } : {}),
          url: (values.url ?? "").trim(),
          ...(totp ? { totp } : {}),
        },
        values,
      ),
      values,
    );
  }
  if (type === "apiKey") {
    if (!values.key) {
      return { error: "Key is required", field: "key" };
    }
    const rawExpiry = (values.expires ?? "").trim();
    const expiresAt = rawExpiry ? parseExpiry(rawExpiry) : null;
    if (rawExpiry && !expiresAt) {
      return { error: "Expires must be a date like 2027-03-31, or blank", field: "expires" };
    }
    return withLimits(
      withTags(
        {
          type: "apiKey",
          name,
          key: values.key ?? "",
          url: (values.url ?? "").trim(),
          ...(expiresAt ? { expiresAt } : {}),
        },
        values,
      ),
      values,
    );
  }
  if (type === "bookmark") {
    const links = linesToLinks(values.links ?? "");
    if (links.length === 0) {
      return { error: "Add at least one link", field: "links" };
    }
    const rawTemplate = site === "other" ? (values.template ?? "").trim() : "";
    const template = rawTemplate ? parseTemplate(rawTemplate) : null;
    if (rawTemplate && !template) {
      return {
        error: "Template must be an http(s) URL with {u} for the handle",
        field: "template",
      };
    }
    return withTags(
      { type: "bookmark", name, site, ...(template ? { template } : {}), links },
      values,
    );
  }
  if (!(values.body ?? "").trim()) {
    return { error: "Body is required", field: "body" };
  }
  return withTags(
    {
      type: "note",
      name,
      body: values.body ?? "",
    },
    values,
  );
}

export function AddEntry({
  onCancel,
  onSave,
  initial,
  title = "Add an entry.",
  templates = [],
}: {
  onCancel: () => void;
  onSave: (fields: EntryFields) => void | Promise<void>;
  initial?: EntryFields;
  title?: string;
  /** Custom site templates already in the vault, offered by the site picker. */
  templates?: readonly string[];
}) {
  const lockType = Boolean(initial);
  const [type, setType] = useState<EntryType>(initial?.type ?? "password");
  const [values, setValues] = useState(() =>
    initial ? valuesFromInitial(initial) : emptyValues("password"),
  );
  const [genLength, setGenLength] = useState(DEFAULT_PASSWORD_LENGTH);
  const [genCharset, setGenCharset] = useState<PasswordCharset>(DEFAULT_PASSWORD_CHARSET);
  const [site, setSite] = useState<SiteKey>(initial?.type === "bookmark" ? initial.site : "tiktok");
  const fields = useMemo(() => fieldsForType(type, lockType, site), [type, lockType, site]);
  const [field, setField] = useState<FieldName>(fields[0]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const cancel = () => {
    if (!pending.current) onCancel();
  };

  const setValue = (key: string, value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    setError(null);
  };

  const changeType = (next: EntryType) => {
    if (lockType || next === type) {
      return;
    }
    setType(next);
    setValues(emptyValues(next));
    setField("type");
    setError(null);
  };

  const fillGeneratedPassword = () => {
    if (pending.current || type !== "password") {
      return;
    }
    setValue("password", generatePassword(genLength, genCharset));
    setField("password");
  };

  const submit = async () => {
    if (pending.current) {
      return;
    }
    const built = buildFields(type, values, site);
    if ("error" in built) {
      setError(built.error);
      setField(built.field);
      return;
    }
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      await onSave(built);
    } catch (err) {
      pending.current = false;
      setBusy(false);
      setError(err instanceof Error ? err.message : "Could not save entry");
    }
  };

  const cycle = (direction: 1 | -1) => {
    const index = fields.indexOf(field);
    const next = (index + direction + fields.length) % fields.length;
    setField(fields[next]);
  };

  const cycleType = (direction: 1 | -1) => {
    const index = ENTRY_TYPES.indexOf(type);
    const next = ENTRY_TYPES[(index + direction + ENTRY_TYPES.length) % ENTRY_TYPES.length];
    changeType(next);
  };

  useInput((input, key) => {
    if (pending.current) return;
    if (key.escape) {
      cancel();
      return;
    }
    if (key.ctrl && input.toLowerCase() === "s") {
      void submit();
      return;
    }
    if (key.ctrl && input.toLowerCase() === "g") {
      fillGeneratedPassword();
      return;
    }
    if (key.leftArrow || key.rightArrow) {
      const direction = key.rightArrow ? 1 : -1;
      if (field === "type" && !lockType) {
        cycleType(direction);
        return;
      }
      if (field === "length") {
        setGenLength((current) => cyclePasswordLength(current, direction));
        return;
      }
      if (field === "charset") {
        setGenCharset((current) => cyclePasswordCharset(current, direction));
        return;
      }
      if (field === "site") {
        const next = cycleSiteChoice({ site, template: values.template }, templates, direction);
        setSite(next.site);
        setValue("template", next.template ?? "");
      }
      return;
    }
    if (key.tab) {
      cycle(key.shift ? -1 : 1);
      return;
    }
    if (field === "body" || field === "notes" || field === "links") {
      // Multiline fields move their own cursor and call onExitUp/onExitDown at the edges.
      return;
    }
    if (key.downArrow) {
      cycle(1);
      return;
    }
    if (key.upArrow) {
      cycle(-1);
    }
  });

  const footer =
    type === "note"
      ? "Tab next  ←→↑↓ move  Enter newline  Ctrl+S save  Esc cancel"
      : type === "bookmark"
        ? "Tab next  ←→ site/move  Enter newline  Ctrl+S save  Esc cancel"
        : type === "password"
          ? "Tab next  ←→ options  Ctrl+G generate  Ctrl+S save  Esc cancel"
          : "Tab next  Ctrl+S save  Esc cancel";

  // The multiline field (body / links) scrolls inside whatever rows the rest of the form leaves.
  const { columns, rows } = useTerminalSize();
  const width = columns ? columns - 2 : undefined;
  const totpWarning = type === "password" && (field === "totp" || Boolean(values.totp));
  const limitsHint = field === "methods" || field === "paths" || field === "returns";
  const expiresHint = field === "expires";
  const multilineRows = fitRows(
    rows,
    FORM_CHROME_ROWS +
      wrappedLines(footer, width) +
      (totpWarning ? 1 + wrappedLines(TOTP_WARNING, width) : 0) +
      (limitsHint ? 1 + wrappedLines(LIMITS_HINT, width) : 0) +
      (expiresHint ? 1 + wrappedLines(EXPIRES_HINT, width) : 0) +
      (lockType ? 2 : 0) +
      (fields.length - 1) +
      (type === "password" || type === "bookmark" ? 2 : 0) +
      (error ? 2 : 0),
  );

  return (
    <Frame title={title.replace(/\.$/, "")} footer={footer}>
      <Box gap={2}>
        {busy ? (
          <Busy label="Saving…" />
        ) : (
          <>
            <Action label="Save" onClick={() => void submit()} />
            <Action label="Cancel" variant="ghost" onClick={cancel} />
          </>
        )}
      </Box>
      {error ? (
        <Box marginTop={1}>
          <Text color={theme.danger}>✗ {error}</Text>
        </Box>
      ) : null}
      {lockType ? (
        <Box marginTop={1}>
          <Text dimColor>
            type <Text color={theme.accent}>{TYPE_LABEL[type]}</Text>
          </Text>
        </Box>
      ) : null}
      {/* No shrinking: Yoga would squeeze rows to zero height and drop random lines. */}
      <Box flexDirection="column" marginTop={1} flexShrink={0}>
        {fields.map((name) => {
          if (name === "type" || name === "length" || name === "charset" || name === "site") {
            const value =
              name === "type"
                ? TYPE_LABEL[type]
                : name === "length"
                  ? String(genLength)
                  : name === "site"
                    ? siteLabel(site, parseTemplate(values.template ?? "") ?? undefined)
                    : genCharset;
            const active = field === name;
            return (
              <Field key={name} label={name} active={active}>
                <Text>{active ? <Text color={theme.accent}>◂ {value} ▸</Text> : value}</Text>
              </Field>
            );
          }
          return (
            <Field key={name} label={name} active={field === name}>
              <TextInput
                value={values[name] ?? ""}
                onChange={(value) => setValue(name, value)}
                mask={name === "password" || name === "key" || name === "totp"}
                multiline={name === "body" || name === "notes" || name === "links"}
                maxRows={multilineRows}
                focus={field === name && !busy}
                onExitUp={() => cycle(-1)}
                onExitDown={() => cycle(1)}
                onFocusRequest={() => setField(name)}
                onSubmit={() => {
                  if (name === fields[fields.length - 1]) {
                    void submit();
                    return;
                  }
                  cycle(1);
                }}
              />
            </Field>
          );
        })}
      </Box>
      {type === "password" ? (
        <Box marginTop={1} gap={2}>
          <Action label="Generate" onClick={fillGeneratedPassword} />
        </Box>
      ) : null}
      {totpWarning ? (
        <Box marginTop={1}>
          <Text color={theme.accent}>{TOTP_WARNING}</Text>
        </Box>
      ) : null}
      {limitsHint ? (
        <Box marginTop={1}>
          <Text dimColor>{LIMITS_HINT}</Text>
        </Box>
      ) : null}
      {expiresHint ? (
        <Box marginTop={1}>
          <Text dimColor>{EXPIRES_HINT}</Text>
        </Box>
      ) : null}
      {type === "bookmark" ? (
        <Box marginTop={1}>
          <Text dimColor>
            One handle or full URL per line.
            {SITES[site].template || values.template?.trim()
              ? ""
              : " Other site: use full URLs, or set a template like https://example.com/@{u}."}
          </Text>
        </Box>
      ) : null}
    </Frame>
  );
}
