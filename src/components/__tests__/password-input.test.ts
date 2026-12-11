import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";

const mocks = vi.hoisted(() => ({
  useEffect: vi.fn(),
  useRef: vi.fn(),
  useState: vi.fn(),
}));

vi.mock("react", async (importOriginal) => {
  const original = await importOriginal<typeof import("react")>();
  return {
    ...original,
    useEffect: mocks.useEffect,
    useRef: mocks.useRef,
    useState: mocks.useState,
  };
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
  const [label] = button.props.children as ElementLike[];
  return { input, button, name: label.props.children, setVisible };
}

describe("PasswordInput", () => {
  beforeEach(() => {
    mocks.useState.mockReset();
    mocks.useEffect.mockReset();
    mocks.useRef.mockReturnValue({ current: null });
    vi.stubGlobal("React", React);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("starts hidden with a button that cannot submit the form", () => {
    const { input, button, name } = render(false);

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
        "aria-pressed": false,
        "aria-controls": "login-password",
      }),
    );
    expect(name).toBe("Show password");
  });

  it("shows the password as text once toggled, keeping the button's name", () => {
    const { input, button, name } = render(true);

    expect(input.props.type).toBe("text");
    expect(input.props.autoComplete).toBe("current-password");
    expect(name).toBe("Show password");
    expect(button.props["aria-pressed"]).toBe(true);
  });

  it("flips visibility when the button is pressed", () => {
    const { button, setVisible } = render(false);

    (button.props.onClick as () => void)();

    expect(setVisible).toHaveBeenCalledWith(true);
  });

  it("hides the password again when its form is submitted", () => {
    const form = new EventTarget();
    mocks.useRef.mockReturnValue({ current: { form } });
    const { setVisible } = render(true);
    const effect = mocks.useEffect.mock.calls[0][0] as () => () => void;

    const cleanup = effect();
    form.dispatchEvent(new Event("submit"));
    expect(setVisible).toHaveBeenCalledWith(false);

    setVisible.mockClear();
    cleanup();
    form.dispatchEvent(new Event("submit"));
    expect(setVisible).not.toHaveBeenCalled();
  });

  it("leaves room on the right of the input for the button", () => {
    const { input } = render(false);

    expect(input.props.className).toBe("w-full px-3 pr-12");
  });
});
