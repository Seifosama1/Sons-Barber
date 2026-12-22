/**
 * Notification text helper — returns title/body in the client's preferred language.
 * Fetches the client's lang from profiles, defaults to 'ar'.
 */
import { serviceSelect } from './serviceDb'

async function getClientLang(clientId) {
  if (!clientId) return 'ar'
  const { data } = await serviceSelect(`profiles?select=lang&id=eq.${encodeURIComponent(clientId)}`)
  return data?.[0]?.lang || 'ar'
}

export async function bookingApprovedText(clientId, barberName) {
  const lang = await getClientLang(clientId)
  return lang === 'en'
    ? { title: 'Booking Confirmed ✓', body: `Your appointment with ${barberName || 'your barber'} has been confirmed. See you soon!` }
    : { title: 'تم قبول حجزك ✓', body: `تم تأكيد موعدك مع ${barberName || 'الحلاق'}. نراك قريباً!` }
}

export async function bookingRejectedText(clientId, adminPhone) {
  const lang = await getClientLang(clientId)
  return lang === 'en'
    ? { title: 'Booking Rejected', body: `Unfortunately your booking request was rejected. Contact us: ${adminPhone}` }
    : { title: 'تم رفض حجزك', body: `للأسف تم رفض طلب الحجز. للاستفسار تواصل معنا على: ${adminPhone}` }
}

export async function queueTurnText(clientId, barberName) {
  const lang = await getClientLang(clientId)
  return lang === 'en'
    ? { title: "It's Your Turn!", body: `${barberName || 'Your barber'} is ready for you now. Head to the salon.` }
    : { title: 'حان دورك!', body: `${barberName || 'الحلاق'} جاهز لك الآن، توجه للمحل.` }
}

export async function queueNextTurnText(clientId, barberName) {
  const lang = await getClientLang(clientId)
  return lang === 'en'
    ? { title: 'Queue Update', body: `It's your turn with ${barberName || 'your barber'}` }
    : { title: 'تحديث طابور الانتظار', body: `حان دورك الآن مع ${barberName || 'الحلاق'}` }
}

export async function queueUpdateText(clientId, barberName, aheadCount) {
  const lang = await getClientLang(clientId)
  return lang === 'en'
    ? { title: 'Queue Update', body: `${aheadCount} ${aheadCount === 1 ? 'person' : 'people'} ahead of you with ${barberName}. We'll notify you when it's your turn.` }
    : { title: 'تحديث طابور الانتظار', body: `يوجد ${aheadCount} عملاء قبلك في الدور عند ${barberName}. سنبلغك فور اقتراب دورك.` }
}

export async function ratingRequestText(clientId, barberName) {
  const lang = await getClientLang(clientId)
  return lang === 'en'
    ? { title: 'How was your experience? ⭐', body: `Rate your session with ${barberName || 'your barber'}` }
    : { title: 'كيف كانت تجربتك؟ ⭐', body: `قيّم جلستك مع ${barberName || 'الحلاق'}` }
}

export async function storyLikeText(ownerId, likerName) {
  const lang = await getClientLang(ownerId)
  const name = likerName || (lang === 'en' ? 'Someone' : 'شخص ما')
  return lang === 'en'
    ? { title: 'Story Liked ❤️', body: `${name} liked your story.` }
    : { title: 'إعجاب بقصتك ❤️', body: `أعجب ${name} بقصتك.` }
}

export async function barberQueueJoinText(barberId, clientName, othersCount = 0) {
  const lang = await getClientLang(barberId)
  const name = clientName || (lang === 'en' ? 'A client' : 'عميل')
  if (lang === 'en') {
    return {
      title: 'New Client in Queue',
      body: othersCount > 0
        ? `${name} has joined your queue (${othersCount} ${othersCount === 1 ? 'other' : 'others'} waiting).`
        : `${name} has joined your queue.`
    }
  }
  return {
    title: 'عميل جديد في الطابور',
    body: othersCount > 0
      ? `انضم ${name} إلى طابورك (${othersCount} في الانتظار).`
      : `انضم ${name} إلى طابورك.`
  }
}

export async function barberQueueRequestText(barberId, clientName, othersCount = 0) {
  const lang = await getClientLang(barberId)
  const name = clientName || (lang === 'en' ? 'A client' : 'عميل')
  if (lang === 'en') {
    return {
      title: 'New Queue Request',
      body: `${name} has requested to join your queue (${othersCount} ${othersCount === 1 ? 'other' : 'others'} waiting).`
    }
  }
  return {
    title: 'طلب انضمام للطابور',
    body: `طلب ${name} الانضمام إلى طابورك (${othersCount} في الانتظار).`
  }
}

export async function waitlistApprovedText(clientId, barberName, position) {
  const lang = await getClientLang(clientId)
  return lang === 'en'
    ? { title: 'Queue Request Accepted ✓', body: `Your request to join ${barberName || 'your barber'}'s queue was accepted, you are #${position}.` }
    : { title: 'تم قبول طلب الطابور ✓', body: `تم قبول طلبك للانضمام لطابور ${barberName || 'الحلاق'}، دورك رقم #${position}.` }
}

export async function waitlistRejectedText(clientId, adminPhone) {
  const lang = await getClientLang(clientId)
  return lang === 'en'
    ? { title: 'Queue Request Rejected', body: `Unfortunately your queue request was rejected. Contact us: ${adminPhone}` }
    : { title: 'تم رفض طلب الطابور', body: `للأسف تم رفض طلب الانضمام للطابور. تواصل معنا على: ${adminPhone}` }
}
