import { useState } from "react";
import { Box, Text, useInput } from "ink";
import { Frame } from "./Frame.js";
import { Field, TextInput } from "./TextInput.js";

const FIELDS = ["name", "username", "password", "url"] as const;
type FieldName = (typeof FIELDS)[number];

export function AddEntry({
  onCancel,
  onSave,
}: {
  onCancel: () => void;
  onSave: (fields: {
    name: string;
    username: string;
    password: string;
    url: string;
  }) => void | Promise<void>;
}) {
  const [values, setValues] = useState({
    name: "",
    username: "",
    password: "",
    url: "",
  });
  const [field, setField] = useState<FieldName>("name");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const setValue = (key: FieldName, value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    setError(null);
  };

  const submit = async () => {
    if (busy) {
      return;
    }
    if (!values.name.trim()) {
      setError("Name is required");
      setField("name");
      return;
    }
    if (!values.password) {
      setError("Password is required");
      setField("password");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave({
        name: values.name.trim(),
        username: values.username.trim(),
        password: values.password,
        url: values.url.trim(),
      });
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error ? err.message : "Could not save entry");
    }
  };

  const cycle = (direction: 1 | -1) => {
    const index = FIELDS.indexOf(field);
    const next = (index + direction + FIELDS.length) % FIELDS.length;
    setField(FIELDS[next]);
  };

  useInput((input, key) => {
    if (key.escape) {
      onCancel();
      return;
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

  return (
    <Frame footer="Tab next  Enter save  Esc cancel">
      <Text>Add an entry.</Text>
      <Box flexDirection="column" marginTop={1}>
        {FIELDS.map((name) => (
          <Field key={name} label={name} active={field === name}>
            <TextInput
              value={values[name]}
              onChange={(value) => setValue(name, value)}
              mask={name === "password"}
              focus={field === name && !busy}
              onSubmit={() => {
                if (name === "url") {
                  void submit();
                  return;
                }
                cycle(1);
              }}
            />
          </Field>
        ))}
      </Box>
      {error ? (
        <Box marginTop={1}>
          <Text color="red">{error}</Text>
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
