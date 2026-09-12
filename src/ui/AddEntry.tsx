import { useMemo, useState } from "react";
import { Box, Text, useInput } from "ink";
import { generatePassword } from "../password.js";
import type { EntryFields, EntryType } from "../types.js";
import { Action } from "./Action.js";
import { Frame } from "./Frame.js";
import { Field, TextInput } from "./TextInput.js";
import { theme } from "./theme.js";

const ENTRY_TYPES: EntryType[] = ["password", "apiKey", "note"];

const TYPE_LABEL: Record<EntryType, string> = {
  password: "password",
  apiKey: "api key",
  note: "note",
};

type FieldName = "type" | "name" | "username" | "password" | "url" | "key" | "body";

function fieldsForType(type: EntryType, lockType: boolean): FieldName[] {
  const rest: FieldName[] =
    type === "password"
      ? ["name", "username", "password", "url"]
      : type === "apiKey"
        ? ["name", "key", "url"]
        : ["name", "body"];
  return lockType ? rest : ["type", ...rest];
}

function emptyValues(type: EntryType): Record<string, string> {
  if (type === "password") {
    return { name: "", username: "", password: "", url: "" };
  }
  if (type === "apiKey") {
    return { name: "", key: "", url: "" };
  }
  return { name: "", body: "" };
}

function valuesFromInitial(initial: EntryFields): Record<string, string> {
  if (initial.type === "password") {
    return {
      name: initial.name,
      username: initial.username,
      password: initial.password,
      url: initial.url,
    };
  }
  if (initial.type === "apiKey") {
    return {
      name: initial.name,
      key: initial.key,
      url: initial.url,
    };
  }
  return {
    name: initial.name,
    body: initial.body,
  };
}

function buildFields(
  type: EntryType,
  values: Record<string, string>,
): EntryFields | { error: string; field: FieldName } {
  const name = (values.name ?? "").trim();
  if (!name) {
    return { error: "Name is required", field: "name" };
  }
  if (type === "password") {
    if (!values.password) {
      return { error: "Password is required", field: "password" };
    }
    return {
      type: "password",
      name,
      username: (values.username ?? "").trim(),
      password: values.password ?? "",
      url: (values.url ?? "").trim(),
    };
  }
  if (type === "apiKey") {
    if (!values.key) {
      return { error: "Key is required", field: "key" };
    }
    return {
      type: "apiKey",
      name,
      key: values.key ?? "",
      url: (values.url ?? "").trim(),
    };
  }
  if (!(values.body ?? "").trim()) {
    return { error: "Body is required", field: "body" };
  }
  return {
    type: "note",
    name,
    body: values.body ?? "",
  };
}

export function AddEntry({
  onCancel,
  onSave,
  initial,
  title = "Add an entry.",
}: {
  onCancel: () => void;
  onSave: (fields: EntryFields) => void | Promise<void>;
  initial?: EntryFields;
  title?: string;
}) {
  const lockType = Boolean(initial);
  const [type, setType] = useState<EntryType>(initial?.type ?? "password");
  const [values, setValues] = useState(() =>
    initial ? valuesFromInitial(initial) : emptyValues("password"),
  );
  const fields = useMemo(() => fieldsForType(type, lockType), [type, lockType]);
  const [field, setField] = useState<FieldName>(fields[0]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
    if (busy || type !== "password") {
      return;
    }
    setValue("password", generatePassword());
    setField("password");
  };

  const submit = async () => {
    if (busy) {
      return;
    }
    const built = buildFields(type, values);
    if ("error" in built) {
      setError(built.error);
      setField(built.field);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave(built);
    } catch (err) {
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
    if (key.escape) {
      onCancel();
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
    if (field === "type" && !lockType) {
      if (key.leftArrow || key.rightArrow) {
        cycleType(key.rightArrow ? 1 : -1);
        return;
      }
    }
    if (key.tab) {
      cycle(key.shift ? -1 : 1);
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
      ? "Tab next  Enter newline  Ctrl+S save  Esc cancel"
      : type === "password"
        ? "Tab next  Enter save  Ctrl+G generate  Esc cancel"
        : "Tab next  Enter save  Esc cancel";

  return (
    <Frame title={title.replace(/\.$/, "")} footer={footer}>
      {lockType ? (
        <Box marginTop={1}>
          <Text dimColor>
            type <Text color={theme.accent}>{TYPE_LABEL[type]}</Text>
          </Text>
        </Box>
      ) : null}
      <Box flexDirection="column" marginTop={1}>
        {fields.map((name) => {
          if (name === "type") {
            return (
              <Field key="type" label="type" active={field === "type"}>
                <Text>
                  {field === "type" ? (
                    <Text color={theme.accent}>◂ {TYPE_LABEL[type]} ▸</Text>
                  ) : (
                    TYPE_LABEL[type]
                  )}
                </Text>
              </Field>
            );
          }
          return (
            <Field key={name} label={name} active={field === name}>
              <TextInput
                value={values[name] ?? ""}
                onChange={(value) => setValue(name, value)}
                mask={name === "password" || name === "key"}
                multiline={name === "body"}
                focus={field === name && !busy}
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
      {error ? (
        <Box marginTop={1}>
          <Text color={theme.danger}>{error}</Text>
        </Box>
      ) : null}
      {busy ? (
        <Box marginTop={1}>
          <Text dimColor>Writing vault…</Text>
        </Box>
      ) : null}
    </Frame>
  );
}
