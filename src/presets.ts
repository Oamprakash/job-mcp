// Tech employers with offices in Malaysia and the UAE, for watch_region_employers. Only a starting list of names:
// whether each one has a public career board, and jobs in that country, is checked live when the tool runs.

export const REGION_PRESETS: Record<string, { label: string; companies: string[] }> = {
  my: {
    label: "Malaysia",
    companies: [
      "Grab", "Carsome", "Deriv", "StoreHub", "Funding Societies", "Setel", "BigPay", "Boost", "Touch n Go Digital",
      "Aerodyne", "Fave", "ShopBack", "Xendit", "Atome", "MoneyLion", "ServiceRocket", "Exabytes", "EasyParcel",
      "Lalamove", "Mindvalley", "PolicyStreet", "GoGet", "Wise", "Canva", "Shopee",
    ],
  },
  ae: {
    label: "United Arab Emirates",
    companies: [
      "Careem", "Kitopi", "Tabby", "Talabat", "Noon", "Property Finder", "Dubizzle", "Anghami", "Deriv", "Sarwa",
      "YAP", "Wio Bank", "Zywa", "Huspy", "Stake", "Ziina", "Bayzat", "Pemo", "Rain", "BitOasis", "Instashop",
      "Yalla Group", "Swvl", "G42", "NymCard", "Tamara", "Eyewa", "Ounass", "Kaizen Gaming", "Binance",
    ],
  },
};
