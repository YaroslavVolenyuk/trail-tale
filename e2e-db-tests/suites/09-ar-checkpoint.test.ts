import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { getAnonClient } from '../setup/client';
import { seedQuest, type SeededQuest } from '../setup/seed';
import { deleteQuest } from '../setup/cleanup';
import { tag, deviceId, preferAdminWriter } from '../setup/helpers';

const supabase = getAnonClient();
const PLACE = { lat: 48.2082, lng: 16.3738 };
const NEAR = { lat: 48.2083, lng: 16.3738 }; // ~11 m
const FAR = { lat: 48.2091, lng: 16.3738 }; // ~100 m
const CONFIG = {
  radius: 20,
  object_type: 'number',
  content: { uk: '7', en: '7', de: '7' },
  button_label: null,
};

let seeded: SeededQuest;
let arClueId: string;

type Result = { correct?: boolean; finished?: boolean; error?: string };

async function startSession(dev: string): Promise<string> {
  const { data, error } = await supabase.rpc('start_session', {
    p_quest_slug: seeded.slug,
    p_nickname: 'Tester',
    p_device_id: dev,
    p_lang: 'en',
    p_is_test: true,
  });
  if (error) throw error;
  return (data as { session_id: string }).session_id;
}

async function check(
  sid: string,
  dev: string,
  place: { lat: number; lng: number },
  accuracy = 10,
  clueId = arClueId,
): Promise<Result> {
  const { data, error } = await supabase.rpc('check_ar_checkpoint', {
    p_session_id: sid,
    p_clue_id: clueId,
    p_lat: place.lat,
    p_lng: place.lng,
    p_accuracy: accuracy,
    p_device_id: dev,
  });
  if (error) throw error;
  return data as Result;
}

async function currentClue(sid: string): Promise<number> {
  const { data } = await supabase.rpc('get_session', { p_session_id: sid });
  return (data as { current_clue: number }).current_clue;
}

beforeAll(async () => {
  // Clue 0 is an AR checkpoint, clue 1 a regular code clue
  seeded = await seedQuest({
    slug: `ar-${tag()}`,
    clues: [
      { order: 0, code: `ar-${tag()}` },
      { order: 1, code: 'RIGHT' },
    ],
  });
  arClueId = seeded.clues[0]!.id;
  const { error } = await preferAdminWriter()
    .from('clues')
    .update({ ...PLACE, verification_type: 'ar_checkpoint', ar_config: CONFIG })
    .eq('id', arClueId);
  if (error) throw error;
});

afterAll(async () => {
  if (seeded) await deleteQuest(seeded.questId);
});

describe('09 — AR checkpoint', () => {
  it('get_session returns the configuration but not the code', async () => {
    const sid = await startSession(deviceId('ar'));
    const { data } = await supabase.rpc('get_session', { p_session_id: sid });
    const clue = (data as { clue: Record<string, unknown> }).clue;
    expect(clue.verification_type).toBe('ar_checkpoint');
    expect(clue.ar_config).toEqual(CONFIG);
    expect(clue).not.toHaveProperty('code');
  });

  it('rejects bad locations without touching progress', async () => {
    const dev = deviceId('ar');
    const sid = await startSession(dev);
    expect((await check(sid, dev, FAR)).error).toBe('too_far');
    expect((await check(sid, dev, NEAR, 51)).error).toBe('low_accuracy');
    expect((await check(sid, dev, { lat: 91, lng: 0 })).error).toBe('invalid_location');
    expect(await currentClue(sid)).toBe(0);
  });

  it('rejects a device outside the session', async () => {
    const sid = await startSession(deviceId('ar'));
    expect((await check(sid, deviceId('evil'), NEAR)).error).toBe('not_allowed');
    expect(await currentClue(sid)).toBe(0);
  });

  it('completes once; a second tap does not skip the next clue', async () => {
    const dev = deviceId('ar');
    const sid = await startSession(dev);
    expect(await check(sid, dev, NEAR)).toMatchObject({ correct: true, finished: false });
    expect((await check(sid, dev, NEAR)).error).toBe('already_completed');
    expect(await currentClue(sid)).toBe(1);

    // The regular clue is not an AR checkpoint and still takes its code
    const other = await check(sid, dev, NEAR, 10, seeded.clues[1]!.id);
    expect(other.error).toBe('wrong_verification_type');
    const { data } = await supabase.rpc('check_clue_code', {
      p_session_id: sid,
      p_code: 'right',
      p_device_id: dev,
    });
    expect(data).toMatchObject({ correct: true, finished: true });
  });

  it('refuses to store an invalid checkpoint', async () => {
    const { error } = await preferAdminWriter()
      .from('clues')
      .update({ ar_config: { ...CONFIG, radius: 0 } })
      .eq('id', arClueId);
    expect(error?.message).toContain('clues_ar_checkpoint_check');
  });
});

describe('09 — anon access to clues', () => {
  it('cannot read codes or change clues', async () => {
    const { data: read } = await supabase.from('clues').select('code').eq('id', arClueId);
    expect(read ?? []).toEqual([]);

    const { data: changed } = await supabase
      .from('clues')
      .update({ code: 'HACKED' })
      .eq('id', arClueId)
      .select('id');
    expect(changed ?? []).toEqual([]);
  });
});
