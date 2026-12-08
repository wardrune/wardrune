import { existsSync } from "node:fs";
import { useState } from "react";
import { Box, Text } from "ink";
import { useInput } from "./useInput.js";
import { ConfirmAction } from "./ConfirmAction.js";
import { Frame } from "./Frame.js";
import { Field, TextInput } from "./TextInput.js";
import { theme } from "./theme.js";

type FieldName = "path" | "master";

const WARNING = "This file will contain every secret in plain text.";

export function Export({
  defaultPath,
  onCancel,
  onExport,
  fileExists = existsSync,
}: {
  defaultPath: string;
  onCancel: () => void;
  onExport: (
    destPath: string,
    masterPassword: string,
    options: { force: boolean },
  ) => void | Promise<void>;
  fileExists?: (filePath: string) => boolean;
}) {
  const [dest, setDest] = useState(defaultPath);
  const [master, setMaster] = useState("");
  const [field, setField] = useState<FieldName>("path");
  const [error, setError] = useState<string | null>(null);
  const [overwrite, setOverwrite] = useState<boolean | null>(null);

  const trimmed = dest.trim();

  const review = () => {
    if (!trimmed) {
      setError("Path cannot be empty");
      setField("path");
      return;
    }
    if (!master) {
      setError("Enter your master password");
      setField("master");
      return;
    }
    setError(null);
    setOverwrite(fileExists(trimmed));
  };

  useInput(
    (_input, key) => {
      if (key.escape) {
        onCancel();
      } else if (key.tab || key.downArrow || key.upArrow) {
        setField((current) => (current === "path" ? "master" : "path"));
      }
    },
    { isActive: overwrite === null },
  );

  if (overwrite !== null) {
    return (
      <ConfirmAction
        title="Export"
        label={overwrite ? "Overwrite" : "Export"}
        pendingMessage="Writing export…"
        failureMessage="Could not write export"
        onConfirm={() => onExport(trimmed, master, { force: overwrite })}
        onCancel={() => setOverwrite(null)}
        onError={(message) => {
          setOverwrite(null);
          setMaster("");
          setField("master");
          setError(message);
        }}
      >
        <Text color={theme.danger}>{WARNING}</Text>
        <Box marginTop={1}>
          <Text dimColor>{trimmed}</Text>
        </Box>
        <Box marginTop={1}>
          <Text>
            {overwrite
              ? "The file already exists. Overwrite it with every secret in plain text?"
              : "Write every entry to this file in plain text?"}
          </Text>
        </Box>
      </ConfirmAction>
    );
  }

  return (
    <Frame title="Export" footer="Tab switch field  Enter continue  Esc cancel">
      <Text color={theme.danger}>{WARNING}</Text>
      <Box marginTop={1}>
        <Text dimColor>Re-enter the master password. Nothing is written until you confirm.</Text>
      </Box>
      <Box flexDirection="column" marginTop={1}>
        <Field label="path" active={field === "path"}>
          <TextInput
            value={dest}
            onChange={(value) => {
              setDest(value);
              setError(null);
            }}
            focus={field === "path"}
            onSubmit={() => setField("master")}
          />
        </Field>
        <Field label="master" active={field === "master"}>
          <TextInput
            value={master}
            onChange={(value) => {
              setMaster(value);
              setError(null);
            }}
            mask
            focus={field === "master"}
            onSubmit={review}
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
