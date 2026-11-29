import { describe, expect, it } from "vitest";
import { namedMembers } from "./teams.js";

const roster = [
  { id: "scout", name: "Scout" },
  { id: "reviewer", name: "Code Reviewer" },
  { id: "jamie", name: "자비스" },
  { id: "sc", name: "Sc" },
];

describe("namedMembers", () => {
  it("finds @DisplayName in any case", () => {
    expect(namedMembers("ask @SCOUT now", roster)).toEqual(["scout"]);
    expect(namedMembers("ask @scout now", roster)).toEqual(["scout"]);
  });

  it("finds a mention with Korean text right after it", () => {
    expect(namedMembers("@Scout에게 맡겨줘", roster)).toEqual(["scout"]);
    expect(namedMembers("@자비스한테 물어봐", roster)).toEqual(["jamie"]);
  });

  it("finds a name with a space", () => {
    expect(namedMembers("@code reviewer 검토 부탁", roster)).toEqual(["reviewer"]);
    expect(namedMembers("@Code Reviewer가 볼 것", roster)).toEqual(["reviewer"]);
  });

  it("does not match a longer Latin word", () => {
    expect(namedMembers("@Scouting later", roster)).toEqual([]);
    expect(namedMembers("@Scx", roster)).toEqual([]);
  });

  it("ignores an @ inside a word and quoted lines", () => {
    expect(namedMembers("mail me@scout.example", roster)).toEqual([]);
    expect(namedMembers("> @scout said this", roster)).toEqual([]);
  });
});
