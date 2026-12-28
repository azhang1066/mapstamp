import { describe, expect, it, vi } from "vitest";
import { Readable } from "stream";
import type { File } from "@google-cloud/storage";
import { ObjectNotFoundError, ObjectStorageService } from "../lib/objectStorage";

const service = new ObjectStorageService();

describe("downloadObject", () => {
  it("reads metadata once and marks the response private and immutable", async () => {
    const getMetadata = vi.fn().mockResolvedValue([{ contentType: "image/png", size: 3 }]);
    const file = { getMetadata, createReadStream: () => Readable.from([Buffer.from("abc")]) };

    const response = await service.downloadObject(file as unknown as File);

    expect(getMetadata).toHaveBeenCalledTimes(1);
    expect(response.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(await response.text()).toBe("abc");
  });

  it("reports a missing object as not found", async () => {
    const file = { getMetadata: vi.fn().mockRejectedValue(Object.assign(new Error("No such object"), { code: 404 })) };
    await expect(service.downloadObject(file as unknown as File)).rejects.toBeInstanceOf(ObjectNotFoundError);
  });
});
