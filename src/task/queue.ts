// 下载任务队列。
// 队列限制同时执行的任务数，并保留任务状态供后续查询。

// 表示任务当前所处的处理状态。
export type TaskStatus = 'pending' | 'processing' | 'completed' | 'failed'

// 描述队列中保存的单个任务。
export interface QueueTask<Input, Result> {
  id: number
  input: Input
  status: TaskStatus
  createdAt: string
  processedAt?: string
  result?: Result
  error?: string
}

// 描述任务加入队列后的排队结果。
export interface AddTaskResult {
  taskId: number
  pendingAhead: number
  queuePosition: number
}

// 提供带并发限制的内存任务队列。
export class TaskQueue<Input, Result> {
  private tasks: Array<QueueTask<Input, Result>> = []
  private active = 0
  private nextId = 1
  private idleResolvers: Array<() => void> = []
  private taskResolvers = new Map<number, Array<() => void>>()

  constructor(
    private processor: (input: Input) => Promise<Result>,
    private concurrency: number
  ) {
    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw new RangeError('concurrency must be a positive integer')
    }
  }

  // 添加任务并返回当前排队位置。
  add(input: Input): AddTaskResult {
    const task: QueueTask<Input, Result> = {
      id: this.nextId++,
      input,
      status: 'pending',
      createdAt: new Date().toISOString()
    }

    this.tasks.push(task)
    const { pendingAhead, queuePosition } = this.position(task.id)
    queueMicrotask(() => this.process())

    return {
      taskId: task.id,
      pendingAhead,
      queuePosition
    }
  }

  // 按任务 ID 查询任务。
  get(id: number): QueueTask<Input, Result> | undefined {
    return this.tasks.find((task) => task.id === id)
  }

  // 返回任务数组副本。
  list(): Array<QueueTask<Input, Result>> {
    return [...this.tasks]
  }

  // 移除已完成或失败且超过保留时间的任务记录。
  pruneTerminalTasks(retentionMs: number, now = new Date()): number {
    if (retentionMs <= 0) return 0

    const before = this.tasks.length
    const expiresBefore = now.getTime() - retentionMs
    this.tasks = this.tasks.filter((task) => {
      if (!isTerminal(task)) return true

      const timestamp = Date.parse(task.processedAt ?? task.createdAt)
      return Number.isNaN(timestamp) || timestamp > expiresBefore
    })

    return before - this.tasks.length
  }

  // 等待当前队列中所有待处理和处理中任务结束。
  async waitForIdle(): Promise<void> {
    if (this.isIdle()) return

    await new Promise<void>((resolve) => {
      this.idleResolvers.push(resolve)
    })
  }

  // 等待单个任务完成、失败或超时；未传超时时一直等待终态。
  async waitForTask(id: number, timeoutMs?: number): Promise<QueueTask<Input, Result> | undefined> {
    const task = this.get(id)
    if (!task || isTerminal(task)) return task

    await new Promise<void>((resolve) => {
      const timeout = timeoutMs === undefined ? undefined : setTimeout(resolveTask, timeoutMs)
      const resolvers = this.taskResolvers.get(id) ?? []
      resolvers.push(resolveTask)
      this.taskResolvers.set(id, resolvers)

      function resolveTask() {
        if (timeout) clearTimeout(timeout)
        resolve()
      }
    })

    return this.get(id)
  }

  private position(taskId: number): Pick<AddTaskResult, 'pendingAhead' | 'queuePosition'> {
    let pendingAhead = 0
    let queuePosition = -1

    for (const task of this.tasks) {
      if (task.id === taskId) {
        queuePosition = pendingAhead + 1
        break
      }

      if (task.status === 'pending' || task.status === 'processing') {
        pendingAhead++
      }
    }

    return { pendingAhead, queuePosition }
  }

  private process(): void {
    while (this.active < this.concurrency) {
      const task = this.tasks.find((item) => item.status === 'pending')
      if (!task) break

      this.active++
      task.status = 'processing'
      void this.run(task)
    }
  }

  private async run(task: QueueTask<Input, Result>): Promise<void> {
    try {
      task.result = await this.processor(task.input)
      task.status = 'completed'
    } catch (error) {
      task.status = 'failed'
      task.error = error instanceof Error ? error.message : String(error)
    } finally {
      task.processedAt = new Date().toISOString()
      this.active--
      this.process()
      this.resolveTask(task.id)
      this.resolveIdleIfNeeded()
    }
  }

  private isIdle(): boolean {
    return this.active === 0 && this.tasks.every((task) => task.status !== 'pending' && task.status !== 'processing')
  }

  private resolveIdleIfNeeded(): void {
    if (!this.isIdle()) return

    const resolvers = this.idleResolvers.splice(0)
    for (const resolve of resolvers) resolve()
  }

  private resolveTask(id: number): void {
    const resolvers = this.taskResolvers.get(id)
    if (!resolvers) return

    this.taskResolvers.delete(id)
    for (const resolve of resolvers) resolve()
  }
}

function isTerminal(task: QueueTask<unknown, unknown>): boolean {
  return task.status === 'completed' || task.status === 'failed'
}
