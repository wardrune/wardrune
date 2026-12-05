import { Text } from "ink";
import { Clickable } from "./mouse.js";
import { theme } from "./theme.js";

export type ActionVariant = "primary" | "danger" | "ghost";

export function Action({
  label,
  onClick,
  variant = "primary",
  focused = false,
}: {
  label: string;
  onClick: () => void;
  variant?: ActionVariant;
  focused?: boolean;
}) {
  const color =
    variant === "danger" ? theme.danger : variant === "ghost" ? undefined : theme.accent;

  return (
    <Clickable onClick={onClick}>
      <Text color={color} dimColor={variant === "ghost" && !focused} inverse={focused}>
        [ {label} ]
      </Text>
    </Clickable>
  );
}
