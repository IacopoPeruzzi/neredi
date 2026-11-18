import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { PanelDivider, PANEL_STEP, clampDocPanel, docPanelMax } from "./PanelDivider";

const setup = () => {
  const onKeyResize = vi.fn();
  render(<PanelDivider width={560} min={320} max={1000} onMouseDown={() => {}} onKeyResize={onKeyResize} />);
  return { sep: screen.getByRole("separator", { name: /Ridimensiona il pannello documento/ }), onKeyResize };
};

describe("PanelDivider (T9.2)", () => {
  it("è un separatore verticale focalizzabile con valori annunciati", () => {
    const { sep } = setup();
    expect(sep.getAttribute("aria-orientation")).toBe("vertical");
    expect(sep.getAttribute("tabindex")).toBe("0");
    expect(sep.getAttribute("aria-valuenow")).toBe("560");
    expect(sep.getAttribute("aria-valuemin")).toBe("320");
    expect(sep.getAttribute("aria-valuemax")).toBe("1000");
  });
  it("← allarga, → restringe, Maiusc = passo grande; altri tasti ignorati", () => {
    const { sep, onKeyResize } = setup();
    fireEvent.keyDown(sep, { key: "ArrowLeft" });
    expect(onKeyResize).toHaveBeenLastCalledWith(PANEL_STEP);
    fireEvent.keyDown(sep, { key: "ArrowRight" });
    expect(onKeyResize).toHaveBeenLastCalledWith(-PANEL_STEP);
    fireEvent.keyDown(sep, { key: "ArrowLeft", shiftKey: true });
    expect(onKeyResize).toHaveBeenLastCalledWith(PANEL_STEP * 4);
    onKeyResize.mockClear();
    fireEvent.keyDown(sep, { key: "a" });
    expect(onKeyResize).not.toHaveBeenCalled();
  });

  it("limiti: lo spazio per la chat conta, ma il minimo vince a finestre strette", () => {
    expect(docPanelMax(1600)).toBe(1000);
    expect(docPanelMax(1000)).toBe(640);
    expect(docPanelMax(600)).toBe(320); // prima: 240, sotto il minimo
    expect(docPanelMax(320)).toBe(320); // prima: -40
    expect(clampDocPanel(560, 600)).toBe(320);
    expect(clampDocPanel(100, 1600)).toBe(320);
    expect(clampDocPanel(5000, 1600)).toBe(1000);
  });
});
