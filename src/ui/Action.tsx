import { Text } from "ink";
import { Clickable } from "./mouse.js";
import { theme } from "./theme.js";

export type ActionVariant = "primary" | "danger" | "ghost";

export function Action({
  label,
  onClick,
  variant = "primary",
}: {
  label: string;
  onClick: () => void;
  variant?: ActionVariant;
}) {
  const color =
    variant === "danger"
      ? theme.danger
      : variant === "ghost"
        ? undefined
        : theme.accent;

  return (
    <Clickable onClick={onClick}>
      {variant === "ghost" ? (
        <Text dimColor>[ {label} ]</Text>
      ) : (
        <Text color={color}>[ {label} ]</Text>
      )}
    </Clickable>
  );
}
