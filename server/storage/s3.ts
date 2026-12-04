/**
 * S3 兼容对象存储：阿里云 OSS、腾讯云 COS、MinIO 等均提供 S3 兼容接口。
 *
 * 所有读写都经过应用服务器，桶保持私有，不需要给浏览器配置跨域规则，
 * 也不依赖签名 URL 在不同厂商之间的行为差异。
 */
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Readable } from "node:stream";
import { ENV } from "../_core/env";
import { normalizeKey, type ByteRange, type ObjectHead, type ObjectStream, type StorageDriver } from "./types";

export type S3Options = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
};

export function createS3Driver(options: S3Options): StorageDriver {
  if (!options.endpoint || !options.bucket || !options.accessKeyId || !options.secretAccessKey) {
    throw new Error("对象存储配置不完整：需要 S3_ENDPOINT、S3_BUCKET、S3_ACCESS_KEY_ID、S3_SECRET_ACCESS_KEY");
  }
  const client = new S3Client({
    endpoint: options.endpoint,
    region: options.region,
    forcePathStyle: options.forcePathStyle,
    credentials: {
      accessKeyId: options.accessKeyId,
      secretAccessKey: options.secretAccessKey,
    },
  });
  const Bucket = options.bucket;

  return {
    name: "s3",

    async put(key, body, putOptions) {
      await client.send(
        new PutObjectCommand({
          Bucket,
          Key: normalizeKey(key),
          Body: body,
          ContentType: putOptions.contentType,
          ContentLength: putOptions.contentLength,
        }),
      );
    },

    async get(key, range?: ByteRange): Promise<ObjectStream> {
      const result = await client.send(
        new GetObjectCommand({
          Bucket,
          Key: normalizeKey(key),
          Range: range ? `bytes=${range.start}-${range.end}` : undefined,
        }),
      );
      const size = Number(result.ContentRange?.split("/")[1] ?? result.ContentLength ?? 0);
      return {
        stream: result.Body as unknown as Readable,
        size,
        contentLength: Number(result.ContentLength ?? 0),
        contentRange: result.ContentRange,
        contentType: result.ContentType,
      };
    },

    async head(key): Promise<ObjectHead> {
      const result = await client.send(new HeadObjectCommand({ Bucket, Key: normalizeKey(key) }));
      return { size: Number(result.ContentLength ?? 0), contentType: result.ContentType };
    },

    async delete(key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: normalizeKey(key) }));
    },
  };
}

export function s3DriverFromEnv() {
  return createS3Driver({
    endpoint: ENV.s3Endpoint,
    region: ENV.s3Region,
    bucket: ENV.s3Bucket,
    accessKeyId: ENV.s3AccessKeyId,
    secretAccessKey: ENV.s3SecretAccessKey,
    forcePathStyle: ENV.s3ForcePathStyle,
  });
}
