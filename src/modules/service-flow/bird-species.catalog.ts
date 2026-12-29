/**
 * Named bird species used for discovery and practice review.
 * A generic "bird" approval never grants any of these scopes.
 * Codes are stable once released. Colour mutations and pigeon breeds share
 * the underlying species scope.
 */
export const BIRD_SPECIES = [
  ['bird_budgerigar', 'বাজরিগার', 'Budgerigar', 'Melopsittacus undulatus', ['Budgie', 'বাজিগার', 'বাজি']],
  ['bird_cockatiel', 'কোকাটেল', 'Cockatiel', 'Nymphicus hollandicus', ['Cockateel', 'ককাটেল']],
  ['bird_ringneck', 'টিয়া (রিংনেক)', 'Indian ringneck', 'Psittacula krameri', ['Ring neck', 'Rose-ringed parakeet', 'টিয়া', 'টিয়া']],
  ['bird_alexandrine', 'অ্যালেক্সান্দ্রিন টিয়া', 'Alexandrine parakeet', 'Psittacula eupatria', ['Alexandrine', 'টিয়া']],
  ['bird_blue_gold_macaw', 'নীল-হলুদ ম্যাকাও', 'Blue-and-gold macaw', 'Ara ararauna', ['Blue gold macaw', 'Macaw', 'ম্যাকাও', 'মেকাও']],
  ['bird_scarlet_macaw', 'স্কারলেট ম্যাকাও', 'Scarlet macaw', 'Ara macao', ['Macaw', 'ম্যাকাও', 'লাল ম্যাকাও']],
  ['bird_green_wing_macaw', 'গ্রিন উইং ম্যাকাও', 'Green-winged macaw', 'Ara chloropterus', ['Red-and-green macaw', 'Macaw', 'ম্যাকাও']],
  ['bird_hyacinth_macaw', 'হায়াসিন্থ ম্যাকাও', 'Hyacinth macaw', 'Anodorhynchus hyacinthinus', ['Macaw', 'ম্যাকাও']],
  ['bird_african_grey', 'আফ্রিকান গ্রে', 'African grey parrot', 'Psittacus erithacus', ['Grey parrot', 'গ্রে প্যারট']],
  ['bird_peach_lovebird', 'পিচ ফেসড লাভবার্ড', 'Peach-faced lovebird', 'Agapornis roseicollis', ['Lovebird', 'লাভবার্ড']],
  ['bird_fischer_lovebird', 'ফিশার লাভবার্ড', "Fischer's lovebird", 'Agapornis fischeri', ['Lovebird', 'লাভবার্ড']],
  ['bird_sun_conure', 'সান কনিউর', 'Sun conure', 'Aratinga solstitialis', ['Conure', 'কনুর']],
  ['bird_green_cheek_conure', 'গ্রিন চীক কনিউর', 'Green-cheeked conure', 'Pyrrhura molinae', ['Conure', 'কনুর']],
  ['bird_sulphur_cockatoo', 'সালফার ক্রেস্টেড কাকাতুয়া', 'Sulphur-crested cockatoo', 'Cacatua galerita', ['Cockatoo', 'কাকাতুয়া']],
  ['bird_blue_fronted_amazon', 'ব্লু ফ্রন্টেড অ্যামাজন', 'Blue-fronted amazon', 'Amazona aestiva', ['Amazon parrot', 'অ্যামাজন প্যারট']],
  ['bird_rainbow_lorikeet', 'রেইনবো লরিকিট', 'Rainbow lorikeet', 'Trichoglossus moluccanus', ['Lorikeet', 'লরিকিট']],
  ['bird_eastern_rosella', 'ইস্টার্ন রোজেলা', 'Eastern rosella', 'Platycercus eximius', ['Rosella', 'রোজেলা']],
  ['bird_common_myna', 'সাধারণ ময়না', 'Common myna', 'Acridotheres tristis', ['Myna', 'ময়না', 'ময়না']],
  ['bird_hill_myna', 'পাহাড়ি ময়না', 'Hill myna', 'Gracula religiosa', ['Myna', 'ময়না', 'ময়না']],
  ['bird_rock_pigeon', 'কবুতর', 'Rock pigeon', 'Columba livia', ['Pigeon', 'Dove', 'ফ্যান্সি কবুতর', 'হোমিং কবুতর']],
  ['bird_zebra_finch', 'জেব্রা ফিঞ্চ', 'Zebra finch', 'Taeniopygia guttata', ['Finch', 'ফিঞ্চ']],
  ['bird_gouldian_finch', 'গোল্ডিয়ান ফিঞ্চ', 'Gouldian finch', 'Erythrura gouldiae', ['Finch', 'ফিঞ্চ']],
  ['bird_society_finch', 'সোসাইটি ফিঞ্চ', 'Society finch', 'Lonchura striata domestica', ['Bengalese finch', 'Finch', 'ফিঞ্চ']],
  ['bird_java_sparrow', 'জাভা স্প্যারো', 'Java sparrow', 'Lonchura oryzivora', ['Java finch', 'জাভা ফিঞ্চ']],
  ['bird_canary', 'ক্যানারি', 'Domestic canary', 'Serinus canaria', ['Canary', 'ক্যানারী']],
] as const;

export type BirdSpeciesCode = (typeof BIRD_SPECIES)[number][0];
export const BIRD_SPECIES_CODES = BIRD_SPECIES.map(row => row[0]);

export function isBirdSpecies(value: unknown): value is BirdSpeciesCode {
  return typeof value === 'string' && (BIRD_SPECIES_CODES as readonly string[]).includes(value);
}

export const birdDiscoveryChoices = BIRD_SPECIES.map(([code, labelBn, labelEn, scientificName, aliases]) => ({
  code, bookingSpecies: code, group: 'PET' as const, labelBn, labelEn, scientificName,
  aliases: [...aliases], imageKey: code,
}));
