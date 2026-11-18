import { describe, expect, it } from "vitest";
import { driveOwnership, type DriveMeta } from "./drive-path";

// Albero sintetico di Drive: id → metadati.
const tree: Record<string, DriveMeta | "gone" | null> = {
  root: { name: "DiDi_Next", parents: ["drive"] },
  uA: { name: "user-a", parents: ["root"] },
  uB: { name: "user-b", parents: ["root"] },
  pA: { name: "pat-1", parents: ["uA"] },
  pB: { name: "pat-9", parents: ["uB"] },
  fileA: { name: "a.pdf", parents: ["pA"] },
  fileB: { name: "b.pdf", parents: ["pB"] },
  stray: { name: "x.pdf", parents: ["drive"] }, // fuori da DiDi_Next
  shallow: { name: "y.pdf", parents: ["uA"] }, // manca il livello paziente
  otherRoot: { name: "Altro", parents: ["drive"] },
  uC: { name: "user-a", parents: ["otherRoot"] }, // cartella omonima ma sotto un'altra radice
  pC: { name: "pat-1", parents: ["uC"] },
  fileC: { name: "c.pdf", parents: ["pC"] },
  gone: "gone",
  unreadable: null,
  orphanParent: { name: "z.pdf", parents: ["missing"] },
  missing: "gone",
  folderErr: { name: "w.pdf", parents: ["errFolder"] },
  errFolder: null,
  drive: { name: "Il mio Drive" },
};
const getMeta = async (id: string) => (id in tree ? tree[id] : "gone");

describe("driveOwnership (S11)", () => {
  it("è dell'utente se discende da DiDi_Next/{userId}/{paziente}/", async () => {
    expect(await driveOwnership(getMeta, "fileA", "user-a")).toBe("owned");
  });
  it("il file di un altro utente è negato (il caso S11)", async () => {
    expect(await driveOwnership(getMeta, "fileB", "user-a")).toBe("denied");
    expect(await driveOwnership(getMeta, "fileA", "user-b")).toBe("denied");
  });
  it("file fuori da DiDi_Next, senza livello paziente o sotto una radice omonima: negato", async () => {
    for (const id of ["stray", "shallow", "fileC", "orphanParent"]) expect(await driveOwnership(getMeta, id, "user-a")).toBe("denied");
  });
  it("file già cancellato (404) = gone, idempotente", async () => {
    expect(await driveOwnership(getMeta, "gone", "user-a")).toBe("gone");
  });
  it("metadati non leggibili, del file o di una cartella: error (chiuso per difetto)", async () => {
    expect(await driveOwnership(getMeta, "unreadable", "user-a")).toBe("error");
    expect(await driveOwnership(getMeta, "folderErr", "user-a")).toBe("error");
  });
  it("un'eccezione nella lettura (rete, JSON non valido) è error, non un'eccezione", async () => {
    const boom = async () => {
      throw new TypeError("rete");
    };
    expect(await driveOwnership(boom, "fileA", "user-a")).toBe("error");
    const folderBoom = async (id: string) => {
      if (id === "pA") throw new SyntaxError("json");
      return getMeta(id);
    };
    expect(await driveOwnership(folderBoom, "fileA", "user-a")).toBe("error");
  });
});
