export const APP_DOWNLOAD_URL = '/downloads/almuntadhar-school-app.apk';
export const APP_DOWNLOAD_FILENAME = 'almuntadhar-school-app.apk';
export const APP_ICON_URL = '/assets/app-icon.png';

export function triggerAppDownload(
  url: string = APP_DOWNLOAD_URL,
  filename: string = APP_DOWNLOAD_FILENAME
): void {
  if (typeof document === 'undefined') return;
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  link.rel = 'noopener noreferrer';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
