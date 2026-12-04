/** 运行端口在 listen 后可能因占用而变化，内部读地址必须使用真实端口。 */
let runtimePort = Number(process.env.PORT) || 3000;

export function setRuntimePort(port: number) {
  runtimePort = port;
}

export function getRuntimePort() {
  return runtimePort;
}
