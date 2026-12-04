/**
 * 兼容旧调用面：真正的实现位于 server/adapters/asr。
 * 这里不再调用任何平台内置语音服务。
 */
export {
  transcribeAudio,
  type TranscribeOptions,
  type TranscriptionError,
  type TranscriptionResponse,
  type WhisperResponse,
  type WhisperSegment,
} from "../adapters/asr/index";
