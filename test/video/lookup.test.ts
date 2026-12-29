import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findProgram } from '../../src/video/lookup.js';

const CWD = 'C:\\work\\project';

/** A Windows machine that holds only `files`. `asked` records every path that was checked. */
function windows(files: string[], env: NodeJS.ProcessEnv) {
  const asked: string[] = [];
  const isFile = (file: string) => {
    asked.push(file);
    return files.some((f) => f.toLowerCase() === file.toLowerCase());
  };
  return { asked, find: (name: string) => findProgram(name, { platform: 'win32', env, cwd: CWD, isFile }) };
}

describe('findProgram on Windows', () => {
  it('resolves a bare name to the full path of the .exe, in PATH order', () => {
    const m = windows(['C:\\b\\ffmpeg.exe', 'C:\\c\\ffmpeg.exe'], { PATH: 'C:\\a;C:\\b;C:\\c' });
    expect(m.find('ffmpeg')).toBe('C:\\b\\ffmpeg.exe');
    expect(m.find('ffmpeg.exe')).toBe('C:\\b\\ffmpeg.exe');
    expect(m.find('ffmpeg.EXE')).toBe('C:\\b\\ffmpeg.EXE');
  });

  it('keeps a version in the name: only .exe counts as an extension', () => {
    expect(windows(['C:\\b\\ffmpeg-7.1.exe'], { PATH: 'C:\\b' }).find('ffmpeg-7.1')).toBe('C:\\b\\ffmpeg-7.1.exe');
  });

  it('never answers with the program of the working directory, however PATH spells that folder', () => {
    const files = [`${CWD}\\ffmpeg.exe`, 'C:\\b\\ffmpeg.exe'];
    for (const entry of ['', '.', '.\\', CWD, `${CWD}\\`, 'c:\\WORK\\Project', 'C:/work/project/', 'C:\\work\\x\\..\\project', `"${CWD}"`]) {
      const m = windows(files, { PATH: `${entry};C:\\b` });
      expect(m.find('ffmpeg'), JSON.stringify(entry)).toBe('C:\\b\\ffmpeg.exe');
      expect(m.asked, JSON.stringify(entry)).toEqual(['C:\\b\\ffmpeg.exe']);
      expect(windows(files, { PATH: entry }).find('ffmpeg'), JSON.stringify(entry)).toBeUndefined();
    }
  });

  it('skips every entry that depends on the current folder or drive', () => {
    const m = windows([], { PATH: 'bin;..;..\\bin;C:bin;C:;\\bin;/bin;%TOOLS%\\bin' });
    expect(m.find('ffmpeg')).toBeUndefined();
    expect(m.asked).toEqual([]);
  });

  it('reads quoted entries, a semicolon inside the quotes included, and network folders', () => {
    const PATH = '"C:\\Program Files\\a";"C:\\odd;name";\\\\nas\\tools';
    expect(windows(['C:\\Program Files\\a\\ffmpeg.exe'], { PATH }).find('ffmpeg')).toBe('C:\\Program Files\\a\\ffmpeg.exe');
    expect(windows(['C:\\odd;name\\ffmpeg.exe'], { PATH }).find('ffmpeg')).toBe('C:\\odd;name\\ffmpeg.exe');
    expect(windows(['\\\\nas\\tools\\ffmpeg.exe'], { PATH }).find('ffmpeg')).toBe('\\\\nas\\tools\\ffmpeg.exe');
  });

  it('finds PATH in any casing', () => {
    for (const key of ['PATH', 'Path', 'path']) {
      expect(windows(['C:\\b\\ffmpeg.exe'], { [key]: 'C:\\b' }).find('ffmpeg'), key).toBe('C:\\b\\ffmpeg.exe');
    }
  });

  it('looks for .exe only: a .cmd, .bat or .com is not started', () => {
    const files = ['cmd', 'bat', 'com'].map((ext) => `C:\\b\\ffmpeg.${ext}`);
    const m = windows([...files, 'C:\\b\\ffmpeg'], { PATH: 'C:\\b' });
    for (const name of ['ffmpeg', 'ffmpeg.cmd', 'ffmpeg.bat', 'ffmpeg.com']) expect(m.find(name), name).toBeUndefined();
  });

  it('is undefined when nothing is on PATH, or there is no PATH', () => {
    expect(windows([], { PATH: 'C:\\b' }).find('ffmpeg')).toBeUndefined();
    expect(windows([], {}).find('ffmpeg')).toBeUndefined();
  });

  it('passes an absolute path through, without a lookup', () => {
    const m = windows([], { PATH: 'C:\\b' });
    for (const p of ['D:\\tools\\ffmpeg.exe', 'D:/tools/ffmpeg.exe', '\\\\nas\\tools\\ffmpeg.exe']) expect(m.find(p)).toBe(p);
    expect(m.asked).toEqual([]);
  });

  it('refuses a relative path and says what to set', () => {
    const m = windows([`${CWD}\\bin\\ffmpeg.exe`], { PATH: 'C:\\b' });
    for (const p of ['bin\\ffmpeg.exe', 'bin/ffmpeg', '.\\ffmpeg.exe', '..\\ffmpeg.exe', 'C:ffmpeg.exe']) {
      expect(() => m.find(p), p).toThrow(/BOTTICELLI_FFMPEG.*relative path.*absolute path/s);
    }
    expect(m.asked).toEqual([]);
  });

  it('refuses a path with a root but no drive, which means another file on each drive', () => {
    const m = windows(['C:\\tools\\ffmpeg.exe'], { PATH: 'C:\\b' });
    for (const p of ['\\tools\\ffmpeg.exe', '/tools/ffmpeg.exe']) {
      expect(() => m.find(p), p).toThrow(/BOTTICELLI_FFMPEG.*no drive.*absolute path/s);
    }
    expect(m.asked).toEqual([]);
  });
});

describe('findProgram elsewhere', () => {
  const find = (name: string) =>
    findProgram(name, { platform: 'linux', env: { PATH: '/usr/bin' }, cwd: '/work/project', isFile: () => false });

  it('leaves a bare name to the system lookup and an absolute path as is', () => {
    expect(find('ffmpeg')).toBe('ffmpeg');
    expect(find('/opt/ffmpeg')).toBe('/opt/ffmpeg');
  });

  it('reads a relative path against the working directory of the server', () => {
    expect(find('bin/ffmpeg')).toBe(path.posix.join('/work/project', 'bin/ffmpeg'));
  });
});
