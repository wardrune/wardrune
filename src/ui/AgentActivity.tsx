import { Box, Text } from "ink";
import { useInput } from "./useInput.js";
import { useState } from "react";
import type { AgentLogItem } from "../types.js";
import { Frame } from "./Frame.js";
import { fitRows, listStatus, visibleWindow, wrappedLines } from "./list.js";
import { Clickable } from "./mouse.js";
import { Field, TextInput } from "./TextInput.js";
import { theme } from "./theme.js";
import { useTerminalSize } from "./useTerminalSize.js";

type Outcome = AgentLogItem["via"];

/** Order the `o` key steps through; null shows every outcome. */
const OUTCOME_CYCLE: (Outcome | null)[] = [null, "prompt", "lease", "denied", "timeout", "blocked"];

const OUTCOME_LABEL: Record<Outcome, string> = {
  prompt: "approved",
  lease: "leased",
  denied: "denied",
  timeout: "timed out",
  blocked: "outside limits",
};

/** Case-insensitive match on credential name, origin or path. */
export function matchesActivity(item: AgentLogItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  return !q || [item.name, item.origin, item.path].some((field) => field.toLowerCase().includes(q));
}

/** Agent Broker audit log (approved, denied and unanswered uses), newest first. Names, origins and paths only; never values. */
export function AgentActivity({
  log,
  onBack,
  onLock,
}: {
  log: readonly AgentLogItem[];
  onBack: () => void;
  onLock: () => void;
}) {
  const [filter, setFilter] = useState("");
  const [filterActive, setFilterActive] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // `seq` is the position in the append-only log: a key that never repeats.
  const items = log
    .map((item, seq) => ({ ...item, seq }))
    .reverse()
    .filter((item) => (!outcome || item.via === outcome) && matchesActivity(item, filter));
  const [rawSelected, setSelected] = useState(0);
  const selected = Math.min(rawSelected, Math.max(items.length - 1, 0));
  const { rows, columns } = useTerminalSize();
  const footer = filterActive
    ? "a–z filter  Tab/↓ list  Esc clear"
    : "↑↓ scroll  / filter  o outcome  Esc back  l lock";
  const size = fitRows(rows, 8 + wrappedLines(footer, columns && columns - 2)) ?? items.length;
  const { start, end } = visibleWindow(items.length, selected, size);
  const cycleOutcome = () => {
    setOutcome(
      (current) =>
        OUTCOME_CYCLE[(OUTCOME_CYCLE.indexOf(current) + 1) % OUTCOME_CYCLE.length] ?? null,
    );
    setSelected(0);
  };
  const changeFilter = (value: string | ((previous: string) => string)) => {
    setFilter(value);
    setSelected(0);
  };

  // Same keys as the Home list: `/` or any letter types into the filter, Esc clears it.
  useInput((input, key) => {
    if (filterActive) {
      if (key.escape) {
        changeFilter("");
        setFilterActive(false);
      } else if (key.tab || key.downArrow || key.return) setFilterActive(false);
      return;
    }
    if (key.escape) {
      if (filter || outcome) {
        changeFilter("");
        setOutcome(null);
      } else onBack();
    } else if (input === "l") onLock();
    else if (input === "o") cycleOutcome();
    else if (input === "/") setFilterActive(true);
    else if (key.upArrow) {
      if (selected === 0) setFilterActive(true);
      else setSelected(selected - 1);
    } else if (key.downArrow) setSelected(Math.min(Math.max(items.length - 1, 0), selected + 1));
    else if (
      input &&
      !key.ctrl &&
      !key.meta &&
      !key.leftArrow &&
      !key.rightArrow &&
      !key.tab &&
      !key.return &&
      !input.startsWith("[<")
    ) {
      setFilterActive(true);
      changeFilter((previous) => previous + input);
    }
  });

  const status =
    log.length === 0
      ? undefined
      : [
          items.length ? listStatus(selected, items.length, start, end) : "0 shown",
          outcome ? OUTCOME_LABEL[outcome] : null,
          filter.trim() ? "filter" : null,
        ]
          .filter(Boolean)
          .join(" · ");

  return (
    <Frame title="Agent activity" status={status} footer={footer}>
      {log.length === 0 ? (
        <Text dimColor>No agent requests yet.</Text>
      ) : (
        <Box flexDirection="column">
          <Box>
            <Box flexGrow={1}>
              <Field label="filter" active={filterActive}>
                <TextInput
                  value={filter}
                  onChange={changeFilter}
                  focus={filterActive}
                  onSubmit={() => setFilterActive(false)}
                />
              </Field>
            </Box>
            <Clickable onClick={cycleOutcome}>
              <Text color={outcome ? theme.accent : undefined} dimColor={!outcome}>
                outcome {outcome ? OUTCOME_LABEL[outcome] : "all"}
              </Text>
            </Clickable>
          </Box>
          <Box flexDirection="column" marginTop={1}>
            {items.length === 0 ? (
              <Text dimColor>No matches.</Text>
            ) : (
              items.slice(start, end).map((item, offset) => (
                <Text
                  key={item.seq}
                  inverse={!filterActive && start + offset === selected}
                  wrap="truncate-end"
                >
                  <Text dimColor>{item.at.slice(0, 16).replace("T", " ")} </Text>
                  <Text color={theme.accent}>{item.name}</Text> {item.method}{" "}
                  {item.method === "SSH" ? item.path : `${item.origin}${item.path}`}{" "}
                  {item.via === "denied" || item.via === "timeout" || item.via === "blocked" ? (
                    <Text color={theme.danger}>
                      {item.via === "denied"
                        ? "denied"
                        : item.via === "blocked"
                          ? "outside limits"
                          : "no answer"}
                    </Text>
                  ) : (
                    <>
                      {item.method === "SSH" ? (
                        <Text color={theme.success}>signed</Text>
                      ) : (
                        <Text
                          color={item.status && item.status < 400 ? theme.success : theme.danger}
                        >
                          {item.status ?? "failed"}
                        </Text>
                      )}
                      <Text dimColor> {item.via === "lease" ? "lease" : "approved"}</Text>
                    </>
                  )}
                </Text>
              ))
            )}
          </Box>
        </Box>
      )}
    </Frame>
  );
}
