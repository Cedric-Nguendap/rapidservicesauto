'use server';

import { z } from 'zod';
import { deleteBanner, deleteContent, deleteFaq, restoreContentVersion, saveBanner, saveContent, saveFaq } from '@/modules/content';
import { storeImage } from '@/modules/media';
import { parseForm, type ActionState } from '@/platform/http/action';
import { redirectWithToast } from '@/platform/http/flash';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

const imageOf = (form: FormData, name: string) => {
  const file = form.get(name);
  return file instanceof File && file.size > 0 ? file : null;
};

export async function saveContentAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({
      id: f.optId(), kind: z.enum(['page', 'article']), title: f.text(160), slug: f.optText(120), excerpt: f.optText(400), body: f.optText(200_000),
      topic: f.optText(60), seoDescription: f.optText(300), showInFooter: f.bool(), status: z.enum(['draft', 'published', 'archived']), removeCover: f.bool(),
    }), form);
    const cover = imageOf(form, 'cover');
    const coverMediaId = cover ? (await storeImage(cover, 'articles', actor.userId)).id : input.removeCover ? null : undefined;
    const id = await saveContent(actor, { ...input, coverMediaId });
    if (!input.id) await redirectWithToast(`/admin/contenus/${id}`, 'Contenu créé.');
    return 'Contenu enregistré.';
  });
}

export async function restoreVersionAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    await restoreContentVersion(actor, parseForm(z.object({ versionId: f.id() }), form).versionId);
    return 'Version restaurée.';
  });
}

export async function saveFaqAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    await saveFaq(actor, parseForm(z.object({
      id: f.optId(), question: f.text(300), answer: f.text(10_000), topic: f.optText(60), position: f.optInt(0, 1000).transform((v) => v ?? 0), isPublished: f.bool(),
    }), form));
    return 'Question enregistrée.';
  });
}

export async function deleteFaqAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    await deleteFaq(actor, parseForm(z.object({ id: f.id() }), form).id);
    return 'Question supprimée.';
  });
}

export async function saveBannerAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({
      id: f.optId(), title: f.text(120), text: f.optText(300), ctaLabel: f.optText(40), href: f.optText(300), startsAt: f.optDate(), endsAt: f.optDate(),
      isActive: f.bool(), position: f.optInt(0, 1000).transform((v) => v ?? 0), removeImage: f.bool(),
    }), form);
    const image = imageOf(form, 'image');
    const mediaId = image ? (await storeImage(image, 'bannieres', actor.userId)).id : input.removeImage ? null : undefined;
    await saveBanner(actor, { ...input, ...(mediaId !== undefined ? { mediaId } : {}) });
    return 'Bannière enregistrée.';
  });
}

export async function deleteBannerAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    await deleteBanner(actor, parseForm(z.object({ id: f.id() }), form).id);
    return 'Bannière supprimée.';
  });
}

export async function deleteContentAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { kind, message } = await deleteContent(actor, parseForm(z.object({ id: f.id() }), form).id);
    redirectWithToast(kind === 'article' ? '/admin/contenus/conseils' : '/admin/contenus', message);
  });
}
