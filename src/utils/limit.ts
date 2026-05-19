// 简单并发控制工具。
// 下载图片和解密图片都使用它限制同时运行的 Promise 数量。

export async function limitAll<T>(jobs: Array<() => Promise<T>>, limit: number): Promise<T[]> {
  const results: T[] = new Array(jobs.length)
  let next = 0

  async function worker() {
    while (next < jobs.length) {
      const current = next++
      results[current] = await jobs[current]()
    }
  }

  const workers = Array.from({ length: Math.min(limit, jobs.length) }, () => worker())
  await Promise.all(workers)
  return results
}
