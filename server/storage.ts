/**
 * 存储入口（兼容旧 import 路径）。
 * 实际实现见 server/storage/*：本地磁盘或国内 S3 兼容对象存储，
 * 所有读写都经过应用鉴权，不再使用任何平台预签名接口。
 */
export * from "./storage/index";
