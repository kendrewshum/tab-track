import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";

const mocks = vi.hoisted(() => ({
  useState: vi.fn(),
}));

vi.mock("react", async (importOriginal) => {
  const original = await importOriginal<typeof import("react")>();
  return { ...original, useState: mocks.useState };
});

import { PasswordInput } from "@/components/password-input";

type ElementLike = {
  type?: unknown;
  props: Record<string, unknown> & { children?: unknown };
};

function render(visible: boolean, setVisible = vi.fn()) {
  mocks.useState.mockReturnValue([visible, setVisible]);
  const tree = PasswordInput({
    id: "login-password",
    name: "password",
    autoComplete: "current-password",
    required: true,
    className: "w-full px-3",
  }) as unknown as ElementLike;
  const [input, button] = tree.props.children as ElementLike[];
  return { input, button, setVisible };
}

describe("PasswordInput", () => {
  beforeEach(() => {
    mocks.useState.mockReset();
    vi.stubGlobal("React", React);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("starts hidden with a button that cannot submit the form", () => {
    const { input, button } = render(false);

    expect(input.props).toEqual(
      expect.objectContaining({
        id: "login-password",
        name: "password",
        type: "password",
        autoComplete: "current-password",
        required: true,
      }),
    );
    expect(button.props).toEqual(
      expect.objectContaining({
        type: "button",
        "aria-label": "Show password",
        "aria-pressed": false,
        "aria-controls": "login-password",
      }),
    );
  });

  it("shows the password as text once toggled", () => {
    const { input, button } = render(true);

    expect(input.props.type).toBe("text");
    expect(input.props.autoComplete).toBe("current-password");
    expect(button.props["aria-label"]).toBe("Hide password");
    expect(button.props["aria-pressed"]).toBe(true);
  });

  it("flips visibility when the button is pressed", () => {
    const { button, setVisible } = render(false);

    (button.props.onClick as () => void)();

    expect(setVisible).toHaveBeenCalledWith(true);
  });

  it("leaves room on the right of the input for the button", () => {
    const { input } = render(false);

    expect(input.props.className).toBe("w-full px-3 pr-12");
  });
});
