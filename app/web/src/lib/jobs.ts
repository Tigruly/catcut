import { listen } from '@tauri-apps/api/event';

import { invoke, isTauri } from '@/lib/tauri';
import type { JobSnapshot } from '@/types';

/**
 * Живые события задачи из ядра: `job:update` приходит при каждом изменении
 * прогресса, поэтому опрашивать `job_status` в цикле больше не нужно.
 * `job_status` остаётся страховкой, если событие потерялось.
 */
export type AuxSnapshot = {
  active: boolean;
  phase: string;
  message: string;
  percent: number;
};

type JobListener = (job: JobSnapshot) => void;
type AuxListener = (aux: AuxSnapshot) => void;

const listeners = new Set<JobListener>();
const auxListeners = new Set<AuxListener>();
let started: Promise<void> | null = null;

/**
 * События прогресса приходят чаще, чем нужно интерфейсу: каждый тик раньше
 * перерисовывал всё дерево. Склеиваем их до ~8 раз в секунду, а финальное
 * состояние отдаём сразу — иначе прогресс «залипает» на 99 %.
 */
const FLUSH_MS = 120;
let pendingJob: JobSnapshot | null = null;
let jobTimer: number | null = null;
let pendingAux: AuxSnapshot | null = null;
let auxTimer: number | null = null;

function flushJob() {
  jobTimer = null;
  const job = pendingJob;
  pendingJob = null;
  if (job) for (const fn of listeners) fn(job);
}

function dispatch(job: JobSnapshot) {
  pendingJob = job;
  if (job.done || job.error) {
    if (jobTimer !== null) {
      window.clearTimeout(jobTimer);
      jobTimer = null;
    }
    flushJob();
    return;
  }
  if (jobTimer === null) jobTimer = window.setTimeout(flushJob, FLUSH_MS);
}

function flushAux() {
  auxTimer = null;
  const aux = pendingAux;
  pendingAux = null;
  if (aux) for (const fn of auxListeners) fn(aux);
}

function dispatchAux(aux: AuxSnapshot) {
  pendingAux = aux;
  if (!aux.active) {
    if (auxTimer !== null) {
      window.clearTimeout(auxTimer);
      auxTimer = null;
    }
    flushAux();
    return;
  }
  if (auxTimer === null) auxTimer = window.setTimeout(flushAux, FLUSH_MS);
}

export function startJobStream(): Promise<void> {
  if (started) return started;
  started = (async () => {
    if (!isTauri()) return;
    await listen<JobSnapshot>('job:update', event => {
      const job = event.payload as JobSnapshot;
      if (job) dispatch(job);
    });
    await listen<AuxSnapshot | null>('aux:update', event => {
      const aux = event.payload as AuxSnapshot | null;
      /* null = фоновая задача закончилась. Раньше его молча проглатывали,
         и полоса «35 %…» висела в шапке бесконечно. */
      dispatchAux(aux ?? { active: false, phase: '', message: '', percent: 0 });
    });
  })().catch(() => undefined);
  return started;
}

export function onJob(fn: JobListener): () => void {
  listeners.add(fn);
  void startJobStream();
  void currentJob().then(job => {
    if (job) fn(job);
  });
  return () => {
    listeners.delete(fn);
  };
}

export function onAux(fn: AuxListener): () => void {
  auxListeners.add(fn);
  void startJobStream();
  if (isTauri()) {
    void invoke<AuxSnapshot>('aux_status')
      .then(aux => {
        if (aux) fn(aux);
      })
      .catch(() => undefined);
  }
  return () => {
    auxListeners.delete(fn);
  };
}

export async function currentJob(): Promise<JobSnapshot | null> {
  return invoke<JobSnapshot>('job_status').catch(() => null);
}

/** Ждём событие «задача завершена». Опрос — только страховка раз в 1,5 с. */
export function awaitJobDone(timeoutMs = 30 * 60 * 1000): Promise<JobSnapshot> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = 0;
    let poll = 0;
    const finish = (job: JobSnapshot) => {
      if (settled) return;
      settled = true;
      window.clearInterval(poll);
      window.clearTimeout(timer);
      off();
      resolve(job);
    };
    const off = onJob(job => {
      if (job.done) finish(job);
    });
    timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      off();
      window.clearInterval(poll);
      reject(new Error('задача не ответила за отведённое время'));
    }, timeoutMs);
    poll = window.setInterval(async () => {
      if (settled) return;
      const job = await currentJob();
      if (job?.done) finish(job);
    }, 1500);
  });
}
