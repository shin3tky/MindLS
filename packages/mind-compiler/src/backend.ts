export const DEFAULT_DOCKER_IMAGE = 'mind-docker:8.0.08';

/** 保存時の検査とビルド・実行で使う処理系。 */
export function backendForPlatform(platform = process.platform): 'windows' | 'docker' {
  return platform === 'win32' ? 'windows' : 'docker';
}

export function distributionForPlatform(platform = process.platform): 'windows-9' | 'linux-8' {
  return backendForPlatform(platform) === 'windows' ? 'windows-9' : 'linux-8';
}
