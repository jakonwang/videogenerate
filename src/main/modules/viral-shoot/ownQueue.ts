import { AsyncResource } from 'node:async_hooks'
import type PQueue from 'p-queue'

/** 排队干活。p-queue 会在「上一个干完的人」的名下开工，花的钱就记到别的任务头上；先记住是谁排的队 */
export const addTo = <T>(queue: PQueue, run: () => Promise<T>): Promise<T> => queue.add(AsyncResource.bind(run)) as Promise<T>
