import type * as Electron from "electron";
import { describe, expect, it, vi } from "vite-plus/test";

import { holdBackgroundThrottlingOff, resumeBackgroundThrottling } from "./backgroundThrottling.ts";

function makeContents() {
  const setBackgroundThrottling = vi.fn();
  return {
    contents: { setBackgroundThrottling } as unknown as Electron.WebContents,
    setBackgroundThrottling,
  };
}

describe("backgroundThrottling", () => {
  it("keeps throttling off while any reason holds it and resumes when the last releases", () => {
    const { contents, setBackgroundThrottling } = makeContents();

    holdBackgroundThrottlingOff(contents, "tray-hidden", true);
    expect(setBackgroundThrottling).toHaveBeenLastCalledWith(false);

    holdBackgroundThrottlingOff(contents, "frame-capture", true);
    holdBackgroundThrottlingOff(contents, "tray-hidden", false);
    expect(setBackgroundThrottling).toHaveBeenLastCalledWith(false);

    holdBackgroundThrottlingOff(contents, "frame-capture", false);
    expect(setBackgroundThrottling).toHaveBeenLastCalledWith(true);
  });

  it("does not re-enable throttling while a hold is active on resume", () => {
    const { contents, setBackgroundThrottling } = makeContents();

    holdBackgroundThrottlingOff(contents, "tray-hidden", true);
    setBackgroundThrottling.mockClear();

    resumeBackgroundThrottling(contents);
    expect(setBackgroundThrottling).not.toHaveBeenCalled();

    holdBackgroundThrottlingOff(contents, "tray-hidden", false);
    resumeBackgroundThrottling(contents);
    expect(setBackgroundThrottling).toHaveBeenLastCalledWith(true);
  });
});
