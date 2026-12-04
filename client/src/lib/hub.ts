import type { inferRouterOutputs } from '@trpc/server';
import type { AppRouter } from '../../../server/routers';
export type HubWork=inferRouterOutputs<AppRouter>['works']['list'][number];
export function mediaUrl(id:string,download=false){return `/api/media/${id}/${download?'download':'preview'}`;}
export function bytes(n:number){return n>=1024*1024?(n/1024/1024).toFixed(1)+' MB':Math.max(1,Math.round(n/1024))+' KB';}
export function seconds(n:number|null){if(!n)return '';return `${Math.floor(n/60)}:${String(n%60).padStart(2,'0')}`;}
export class UploadAuthError extends Error {
  constructor(public status: 401 | 403, message: string) {
    super(message);
    this.name = 'UploadAuthError';
  }
}
export function isAuthStatus(status: number): status is 401 | 403 {
  return status === 401 || status === 403;
}
export function shouldRetryUpload(error: unknown): boolean {
  // 会话失效不是网络抖动：继续重传只会反复失败，必须让用户重新登录。
  return !(error instanceof UploadAuthError);
}
export async function uploadDirect(baseUrl: string, file: File, onProgress: (progress: number) => void) {
  const chunkSize = 8 * 1024 * 1024;
  for (let start = 0, index = 0; start < file.size; start += chunkSize, index++) {
    const part = file.slice(start, Math.min(start + chunkSize, file.size), 'application/octet-stream');
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await new Promise<void>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open('PUT', `${baseUrl}/parts/${index}`);
          xhr.setRequestHeader('Content-Type', 'application/octet-stream');
          xhr.timeout = 140000;
          xhr.upload.onprogress = e => {
            if (e.lengthComputable) onProgress(Math.min(99, Math.round((start + e.loaded) / file.size * 100)));
          };
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) return resolve();
            if (isAuthStatus(xhr.status)) {
              reject(new UploadAuthError(xhr.status, xhr.status === 401 ? '登录已过期，请重新登录后继续上传' : '登录状态无效，请重新登录后继续上传'));
              return;
            }
            reject(new Error('分片上传失败，请检查网络后重试'));
          };
          xhr.onerror = () => reject(new Error('上传连接中断，请重试'));
          xhr.ontimeout = () => reject(new Error('上传超时，请换用稳定网络后重试'));
          xhr.send(part);
        });
        break;
      } catch (error) {
        if (!shouldRetryUpload(error) || attempt === 2) throw error;
        await new Promise(resolve => setTimeout(resolve, (attempt + 1) * 700));
      }
    }
  }
  onProgress(100);
}
export function downloadCaption(title:string,body:string,tags:string[]){
 const text=[title,body,tags.map(t=>'#'+t).join(' ')].filter(Boolean).join('\n\n');
 const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=(title.slice(0,50)||'发布文案')+'.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export async function copyText(text:string){await navigator.clipboard.writeText(text);}
