/** A refusal the farmer can act on. `messageBn` is shown as is; the app translates `code` in English mode. */
export class HaatError extends Error {
  constructor(
    readonly code: string,
    readonly messageBn: string,
    readonly status = 422,
  ) {
    super(messageBn);
    this.name = 'HaatError';
  }
}

export const haatErrors = {
  categoryClosed: () => new HaatError('HAAT_CATEGORY_CLOSED', 'এই বিভাগ এখন বন্ধ আছে।'),
  titleRequired: () => new HaatError('HAAT_TITLE_REQUIRED', 'বিজ্ঞাপনের শিরোনাম দিন।'),
  priceInvalid: () => new HaatError('HAAT_PRICE_INVALID', 'সঠিক দাম লিখুন।'),
  areaRequired: () => new HaatError('HAAT_AREA_REQUIRED', 'তালিকা থেকে উপজেলা বেছে নিন।'),
  animalRequired: () => new HaatError('HAAT_ANIMAL_REQUIRED', 'নিবন্ধিত প্রাণী বেছে নিন।'),
  animalNotEligible: () =>
    new HaatError('HAAT_ANIMAL_NOT_ELIGIBLE', 'এই প্রাণী এখন বিক্রিতে তোলা যাবে না। অসুস্থ, বিক্রিত বা মৃত প্রাণীর বিজ্ঞাপন দেওয়া যায় না।'),
  animalWrongCategory: () => new HaatError('HAAT_ANIMAL_WRONG_CATEGORY', 'প্রাণীটি এই বিভাগের নয়।'),
  weightRequired: () => new HaatError('HAAT_WEIGHT_REQUIRED', 'প্রাণীর ওজন পুরোনো বা দেওয়া নেই। আগে ওজন মাপুন।'),
  animalAlreadyListed: () => new HaatError('HAAT_ANIMAL_ALREADY_LISTED', 'এই প্রাণীর একটি বিজ্ঞাপন আগে থেকেই আছে।'),
  meatDateRequired: () => new HaatError('HAAT_MEAT_DATE_REQUIRED', 'কত তারিখ পর্যন্ত মাংস খাওয়া যাবে না, তা দিন।'),
  milkDateRequired: () => new HaatError('HAAT_MILK_DATE_REQUIRED', 'কত তারিখ পর্যন্ত দুধ খাওয়া যাবে না, তা দিন।'),
  poultryRequired: () => new HaatError('HAAT_POULTRY_REQUIRED', 'পাখির সংখ্যা ও গড় ওজন দিন।'),
  produceRequired: () => new HaatError('HAAT_PRODUCE_REQUIRED', 'পণ্যের ধরন, পরিমাণ ও একক দিন।'),
  landRequired: () => new HaatError('HAAT_LAND_REQUIRED', 'জমির পরিমাণ ও কাটার তারিখ দিন।'),
  photoInvalid: () => new HaatError('HAAT_PHOTO_INVALID', 'একটি ছবি গ্রহণ করা যায়নি। ছবিটি বাদ দিয়ে আবার তুলুন।'),
  listingLimit: () => new HaatError('HAAT_LISTING_LIMIT', 'আপনার চালু বিজ্ঞাপনের সীমা পূর্ণ হয়েছে।'),
  sellerBanned: () => new HaatError('HAAT_SELLER_BANNED', 'আপনার হাটে বিক্রি বন্ধ রাখা হয়েছে। সহায়তা টিমের সাথে কথা বলুন।', 403),
  notFound: () => new HaatError('HAAT_NOT_FOUND', 'বিজ্ঞাপনটি পাওয়া যায়নি বা এখন চালু নেই।', 404),
  notAllowed: () => new HaatError('HAAT_NOT_ALLOWED', 'এই অবস্থায় কাজটি করা যাবে না।', 409),
  ownListing: () => new HaatError('HAAT_OWN_LISTING', 'নিজের বিজ্ঞাপনে অনুরোধ পাঠানো যায় না।'),
  blocked: () => new HaatError('HAAT_BLOCKED', 'এই ব্যবহারকারীর সাথে যোগাযোগ বন্ধ আছে।', 403),
  requestLimit: () => new HaatError('HAAT_REQUEST_LIMIT', 'আজকের অনুরোধের সীমা শেষ। কাল আবার চেষ্টা করুন।', 429),
  requestNotFound: () => new HaatError('HAAT_REQUEST_NOT_FOUND', 'অনুরোধটি পাওয়া যায়নি।', 404),
  revealDisabled: () => new HaatError('HAAT_REVEAL_DISABLED', 'নম্বর দেখানো এখন বন্ধ আছে।', 403),
  notAccepted: () => new HaatError('HAAT_NOT_ACCEPTED', 'বিক্রেতা অনুরোধ গ্রহণ করলে বার্তা পাঠানো যাবে।', 409),
  messageRequired: () => new HaatError('HAAT_MESSAGE_REQUIRED', 'বার্তা লিখুন।'),
  reasonRequired: () => new HaatError('HAAT_REASON_REQUIRED', 'কারণ দিন।'),
  invalidUser: () => new HaatError('HAAT_INVALID_USER', 'ব্যবহারকারী সঠিক নয়।'),
};
