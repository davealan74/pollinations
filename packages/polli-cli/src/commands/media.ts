import { Command, Option } from "commander";
import { media, requireKey } from "../lib/api.js";
import { numberOption } from "../lib/number-option.js";
import {
    fail,
    getOutputMode,
    printInfo,
    printResult,
    printSuccess,
    printTable,
} from "../lib/output.js";

type MediaPage = {
    items: {
        id: string;
        source: "uploaded" | "generated";
        contentType: string;
        size: number | null;
        name: string | null;
        model: string | null;
        expiresAt: string;
    }[];
    nextCursor: string | null;
    hasMore: boolean;
};

const DAY_MS = 86_400_000;

const expiry = (expiresAt: string) => {
    const days = Math.ceil((Date.parse(expiresAt) - Date.now()) / DAY_MS);
    return `${expiresAt.slice(0, 10)} (${days}d)`;
};

const list = new Command("list")
    .description("List your uploads and generated files with their expiry")
    .addOption(
        new Option(
            "--source <source>",
            "Only uploads or generated files",
        ).choices(["uploaded", "generated"]),
    )
    .addOption(
        new Option("--type <type>", "Filter by type").choices([
            "image",
            "video",
            "audio",
            "other",
        ]),
    )
    .option("--search <text>", "Search upload names and tags, or models")
    .option("--limit <n>", "Files per page, 1-25", "20")
    .option("--cursor <cursor>", "Continue from a previous page")
    .action(async (opts) => {
        const key = requireKey();
        const query = new URLSearchParams({
            limit: String(numberOption("--limit", opts.limit, 1, 25, true)),
        });
        if (opts.source) query.set("source", opts.source);
        if (opts.type) query.set("type", opts.type);
        if (opts.search) query.set("q", opts.search);
        if (opts.cursor) query.set("cursor", opts.cursor);

        try {
            const fetchPage = () =>
                media<MediaPage>(`/media/mine?${query}`, { apiKey: key });
            let page = await fetchPage();
            // Expired files are skipped server-side, so a page can be empty
            // while older files remain.
            while (!page.items.length && page.nextCursor) {
                query.set("cursor", page.nextCursor);
                page = await fetchPage();
            }
            if (getOutputMode() === "json") {
                printResult(page);
                return;
            }
            printTable(
                page.items.map((item) => ({
                    id: item.id,
                    source: item.source,
                    type: item.contentType,
                    size: item.size,
                    expires: expiry(item.expiresAt),
                    name: item.name ?? item.model ?? "-",
                })),
            );
            if (page.hasMore)
                printInfo(`More: add --cursor ${page.nextCursor}`);
        } catch (error) {
            fail("Failed to list media", error);
        }
    });

const extend = new Command("extend")
    .description("Keep a file longer (renews once 15 days or less remain)")
    .argument("<id>", "File id from `polli media list`")
    .action(async (id: string) => {
        const key = requireKey();
        const path = encodeURIComponent(id);
        try {
            // Extending names the stored version, so a replaced file is never
            // renewed by mistake.
            const { uploadedAt } = await media<{ uploadedAt?: string }>(
                `/${path}/metadata`,
            );
            const result = await media<{ expiresAt: string }>(
                `/media/${path}/extend`,
                {
                    method: "POST",
                    body: { storedAt: uploadedAt },
                    apiKey: key,
                },
            );
            printSuccess(`Expires ${expiry(result.expiresAt)}`);
            if (getOutputMode() === "json") printResult({ id, ...result });
        } catch (error) {
            fail("Failed to extend file", error);
        }
    });

const del = new Command("delete")
    .description("Delete a file you uploaded; its URL stops working")
    .argument("<id>", "File id from `polli media list`")
    .action(async (id: string) => {
        const key = requireKey();
        try {
            const result = await media<{ deleted: true; id: string }>(
                `/media/${encodeURIComponent(id)}`,
                { method: "DELETE", apiKey: key },
            );
            printSuccess(`Deleted ${id}`);
            if (getOutputMode() === "json") printResult(result);
        } catch (error) {
            fail("Failed to delete file", error);
        }
    });

const remove = new Command("remove")
    .description("Take a generated file off your list (it can't be deleted)")
    .argument("<id>", "File id from `polli media list`")
    .action(async (id: string) => {
        const key = requireKey();
        try {
            const result = await media<{ removed: true; id: string }>(
                `/media/mine/${encodeURIComponent(id)}`,
                { method: "DELETE", apiKey: key },
            );
            printSuccess(`Removed ${id} from your list`);
            if (getOutputMode() === "json") printResult(result);
        } catch (error) {
            fail("Failed to remove file", error);
        }
    });

export const mediaCommand = new Command("media")
    .description("Manage your uploads and generated files")
    .addCommand(list)
    .addCommand(extend)
    .addCommand(del)
    .addCommand(remove);
