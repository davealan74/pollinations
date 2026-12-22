import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setKeyOverride } from "../lib/config.js";
import { ExitSignal, setOutputMode } from "../lib/output.js";
import { mediaCommand } from "./media.js";

let stdout: string;
let stderr: string;

beforeEach(() => {
    stdout = "";
    stderr = "";
    setKeyOverride("sk_test");
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
        stdout += chunk;
        return true;
    });
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
        stderr += chunk;
        return true;
    });
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setKeyOverride(undefined);
    setOutputMode("human");
});

function stubFetch(...responses: Response[]) {
    const requests: Request[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
        requests.push(new Request(url, init));
        const response = responses.shift();
        if (!response) throw new Error("unexpected request");
        return response;
    });
    return requests;
}

const run = (...args: string[]) =>
    mediaCommand.parseAsync(args, { from: "user" });

const item = {
    id: "file-1",
    source: "uploaded",
    contentType: "image/png",
    size: 9,
    name: "cat.png",
    model: null,
    expiresAt: "2099-01-01T00:00:00.000Z",
};

describe("media command", () => {
    it("lists files with their expiry, following empty pages", async () => {
        const requests = stubFetch(
            Response.json({ items: [], hasMore: true, nextCursor: "a" }),
            Response.json({ items: [item], hasMore: true, nextCursor: "b" }),
        );

        await run("list", "--source", "uploaded", "--search", "cat");

        const query = new URL(requests[1].url).searchParams;
        expect(Object.fromEntries(query)).toEqual({
            limit: "20",
            source: "uploaded",
            q: "cat",
            cursor: "a",
        });
        expect(requests[1].headers.get("authorization")).toBe("Bearer sk_test");
        expect(stdout).toContain("file-1");
        expect(stdout).toContain("2099-01-01");
        expect(stderr).toContain("--cursor b");
    });

    it("prints the API page as is with --json", async () => {
        setOutputMode("json");
        const page = { items: [item], hasMore: false, nextCursor: null };
        stubFetch(Response.json(page));

        await run("list");

        expect(JSON.parse(stdout)).toEqual(page);
    });

    it("extends the stored version of a file", async () => {
        setOutputMode("json");
        const expiresAt = "2099-02-01T00:00:00.000Z";
        const uploadedAt = "2098-12-01T00:00:00.000Z";
        const requests = stubFetch(
            Response.json({ id: "file-1", uploadedAt }),
            Response.json({ expiresAt }),
        );

        await run("extend", "file-1");

        expect(
            requests.map((r) => [r.method, new URL(r.url).pathname]),
        ).toEqual([
            ["GET", "/file-1/metadata"],
            ["POST", "/media/file-1/extend"],
        ]);
        expect(await requests[1].json()).toEqual({ storedAt: uploadedAt });
        expect(JSON.parse(stdout)).toEqual({ id: "file-1", expiresAt });
    });

    it.each([
        ["delete", "/media/file-1"],
        ["remove", "/media/mine/file-1"],
    ])("%s sends DELETE %s", async (command, path) => {
        const requests = stubFetch(Response.json({ id: "file-1" }));

        await run(command, "file-1");

        expect(requests[0].method).toBe("DELETE");
        expect(new URL(requests[0].url).pathname).toBe(path);
    });

    it("fails with the API error", async () => {
        stubFetch(
            Response.json({ error: "Media item not found" }, { status: 404 }),
        );

        await expect(run("delete", "gone")).rejects.toThrow(ExitSignal);

        expect(stderr).toContain("Media item not found");
    });
});
