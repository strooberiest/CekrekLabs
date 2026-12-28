import { parseAdminIdolPoseName } from '../idols/services/adminIdolPackages';

export interface IdolUploadFileLike {
  name: string;
}

export interface PlannedIdolUpload<T extends IdolUploadFileLike = IdolUploadFileLike> {
  file: T;
  name: string;
}

function withoutPngExtension(filename: string): string {
  return filename.replace(/\.png$/i, '').trim();
}

function naturalFilenameCompare(a: IdolUploadFileLike, b: IdolUploadFileLike): number {
  return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
}

export function planSingleIdolUpload<T extends IdolUploadFileLike>(
  file: T,
  memberName: string,
  poseNumber: number,
): PlannedIdolUpload<T> {
  const filenameName = withoutPngExtension(file.name);
  const parsedFilename = parseAdminIdolPoseName(filenameName);
  const normalizedMember = memberName.trim();
  const safePoseNumber = Math.max(1, Math.floor(poseNumber) || 1);
  return {
    file,
    name: normalizedMember
      ? `${normalizedMember} Pose ${safePoseNumber}`
      : parsedFilename.poseNumber === null
        ? `${filenameName} Pose ${safePoseNumber}`
        : filenameName,
  };
}

/**
 * With a member name, selected files become Pose 1..N in natural filename order.
 * Without a member name, each filename must already end in `Pose <number>`; this
 * supports uploading several members in one selection without mixing packages.
 */
export function planBulkIdolUploads<T extends IdolUploadFileLike>(
  files: T[],
  memberName: string,
): PlannedIdolUpload<T>[] {
  const sorted = [...files].sort(naturalFilenameCompare);
  const normalizedMember = memberName.trim();
  if (normalizedMember) {
    return sorted.map((file, index) => ({ file, name: `${normalizedMember} Pose ${index + 1}` }));
  }

  return sorted.map((file) => {
    const name = withoutPngExtension(file.name);
    if (parseAdminIdolPoseName(name).poseNumber === null) {
      throw new Error(
        `Nama file "${file.name}" belum memiliki nomor pose. Gunakan format "Nama Member Pose 1.png" atau isi Nama Member.`,
      );
    }
    return { file, name };
  });
}
