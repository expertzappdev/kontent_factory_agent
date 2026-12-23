import { db } from './db.js';

/** The style guidance saved for a tone, from the settings snapshot. */
export async function getStyleLogic(styleName) {
    const { data } = await db.from('creative_styles').select('prompt_logic').eq('name', styleName).maybeSingle();
    return data?.prompt_logic || '';
}
