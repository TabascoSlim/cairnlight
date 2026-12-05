import { describe, expect, it } from "vitest";
import { speechByline } from "./speakers";

describe("speechByline", () => {
  it("turns a speech file name into who and when", () => {
    expect(speechByline("1961-01-17_eisenhower_farewell-address")).toBe("Dwight D. Eisenhower, January 17, 1961");
    expect(speechByline("2001-09-11_gw-bush_september-11-address")).toBe("George W. Bush, September 11, 2001");
    expect(speechByline("1992-06-01_ghw-bush_goddard-space-flight-center")).toBe("George H. W. Bush, June 1, 1992");
  });

  it("gives nothing for other note titles or unknown speakers", () => {
    expect(speechByline("Irene Adler")).toBeUndefined();
    expect(speechByline("1962-09-12_jfk_rice")).toBeUndefined();
    expect(speechByline("1962-13-12_kennedy_rice")).toBeUndefined();
    expect(speechByline("1962-09-12_constructor_rice")).toBeUndefined();
    expect(speechByline("1962-09-12_tostring_rice")).toBeUndefined();
  });
});
