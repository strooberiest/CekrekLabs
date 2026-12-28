import { describe, expect, it } from 'vitest';
import {
  planBulkIdolUploads,
  planSingleIdolUpload,
} from '../features/admin/adminIdolUploadPlan';

const file = (name: string) => ({ name });

describe('Admin idol upload planning', () => {
  it('creates one explicitly numbered pose for a single upload', () => {
    expect(planSingleIdolUpload(file('transparent.png'), 'Kim Ji Won', 4).name)
      .toBe('Kim Ji Won Pose 4');
  });

  it('turns multiple files into one sequential member package in natural filename order', () => {
    const plan = planBulkIdolUploads(
      [file('pose-10.png'), file('pose-2.png'), file('pose-1.png')],
      'Kim Ji Won',
    );

    expect(plan.map((item) => item.file.name)).toEqual([
      'pose-1.png',
      'pose-2.png',
      'pose-10.png',
    ]);
    expect(plan.map((item) => item.name)).toEqual([
      'Kim Ji Won Pose 1',
      'Kim Ji Won Pose 2',
      'Kim Ji Won Pose 3',
    ]);
  });

  it('supports many members in one selection when filenames contain member and pose', () => {
    const plan = planBulkIdolUploads(
      [file('Winter Pose 2.png'), file('Karina Pose 1.png'), file('Winter Pose 1.png')],
      '',
    );

    expect(plan.map((item) => item.name)).toEqual([
      'Karina Pose 1',
      'Winter Pose 1',
      'Winter Pose 2',
    ]);
  });

  it('rejects ambiguous bulk filenames before uploading anything', () => {
    expect(() => planBulkIdolUploads([file('Karina.png')], '')).toThrow(
      'Nama file "Karina.png" belum memiliki nomor pose',
    );
  });
});
