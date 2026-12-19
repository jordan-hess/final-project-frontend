// Product catalogue from the Free E-commerce Products API
// (https://github.com/Kolzsticks/Free-Ecommerce-Products-Api).
//
// Every page asks for products with supabase.from('products')...; this file
// intercepts only that table and answers the same chained query
// (select / eq / in / order / limit) from the API's JSON, so the page
// scripts don't change. Every other table, and supabase.auth, still goes to
// Supabase. Load it right after supabaseClient.js.
//
// The API is a general store, so only its fashion items are used. Each one
// is mapped onto this site's own schema: category (Shoes, Accessories,
// T-shirt, Pants, Hoodie), price and was_price in Rand, image_url,
// is_on_sale and is_trending/trend_num.
(function () {
    const API_BASE = "https://kolzsticks.github.io/Free-Ecommerce-Products-Api";
    const MAIN_URL = API_BASE + "/main/products.json";
    const BRANDS_URL = API_BASE + "/clothe_brands/products.json";

    // main/products.json prices are US cents; shown here in Rand.
    const USD_TO_ZAR = 18;

    // main/products.json: API id -> this site's category. Items not listed
    // (electronics, kitchen, beauty...) are left out of the store.
    const MAIN_ITEMS = {
        "21": { category: "Hoodie" },      // Men's Denim Jacket
        "23": { category: "Shoes" },       // Unisex Casual Sneakers
        "24": { category: "Accessories" }, // Leather Tote Bag
        "25": { category: "Accessories" }, // Polarized Sunglasses
        "26": { category: "T-shirt" },     // Men's Formal Shirt
        "27": { category: "Shoes" },       // Women's High Heels
        "28": { category: "T-shirt" },     // Graphic Print T-Shirt
        "29": { category: "Accessories" }, // Women's Designer Handbag
        "30": { category: "Shoes" },       // Comfortable Flip-Flops
        "47": { category: "Accessories" }, // Workout Gloves - Pair
    };

    // clothe_brands/products.json has no category or description and reuses
    // ids, so items are matched by image file name and given their own
    // numeric ids (the cart buttons pass the id as a bare number).
    const BRAND_ITEMS = {
        "campaign-men.jpg": { id: 101, category: "T-shirt", description: "A clean, layered menswear look built around an easy everyday top." },
        "Cargo_Joggers_(1).jpg": { id: 102, category: "Pants", description: "Relaxed cargo joggers with utility pockets and a tapered ankle." },
        "Double_Breasted_Jacket_(1).jpg": { id: 103, category: "Hoodie", description: "A sharp double-breasted jacket that dresses up any fit." },
        "Loafers.jpg": { id: 104, category: "Shoes", description: "Classic slip-on loafers in smooth leather, smart or casual." },
        "Loafers_(1).jpg": { id: 105, category: "Shoes", description: "Chunky-sole loafers with a bold, modern profile." },
        "Oversized_Shirt_Jacket_(2).jpg": { id: 106, category: "Hoodie", description: "An oversized shirt jacket made for layering through the seasons." },
        "Skinny_Fit_(1).jpg": { id: 107, category: "Pants", description: "Skinny-fit trousers with a streamlined, modern silhouette." },
        "Skinny_Fit_Blazer.jpg": { id: 108, category: "Hoodie", description: "A tailored skinny-fit blazer for a crisp, structured look." },
        "Skinny_Fit_Suit_Pants_(1).jpg": { id: 109, category: "Pants", description: "Skinny-fit suit pants that pair with the matching blazer." },
        "Super_Slim-fit_Pants.jpg": { id: 110, category: "Pants", description: "Super slim-fit pants with a clean, cropped finish." },
    };

    const roundRand = (n) => Math.max(9, Math.round(n / 10) * 10 - 1); // R989, R1 349...

    function fromMain(p) {
        const extra = MAIN_ITEMS[p.id];
        if (!extra) return null;
        return {
            id: Number(p.id),
            name: p.name,
            description: p.description,
            image_url: p.image,
            category: extra.category,
            price: roundRand((p.priceCents / 100) * USD_TO_ZAR),
            rating: p.rating,
        };
    }

    function fromBrand(p) {
        const extra = BRAND_ITEMS[p.image.split("/").pop()];
        if (!extra) return null;
        return {
            id: extra.id,
            name: p.name,
            description: extra.description,
            image_url: p.image,
            category: extra.category,
            price: roundRand(p.priceNGN), // treated as Rand: NGN values are already shop-sized
            rating: p.rating,
        };
    }

    // Adds the sale and trending flags the pages filter on. The API has none,
    // so they are set the same way on every load:
    // - every other item in each category is on sale, at about 25% off;
    // - trend_num 1-7 go to the best-rated shoes first, then the best-rated rest.
    function addFlags(rows) {
        const seen = {};
        rows.forEach((r) => {
            seen[r.category] = (seen[r.category] || 0) + 1;
            r.is_on_sale = seen[r.category] % 2 === 0;
            r.was_price = r.is_on_sale ? roundRand(r.price * 1.33) : null;
            r.is_trending = false;
            r.trend_num = null;
        });
        const score = (r) => r.rating.stars * Math.log10(r.rating.count + 1);
        const shoes = rows.filter((r) => r.category === "Shoes").sort((a, b) => score(b) - score(a));
        const rest = rows.filter((r) => r.category !== "Shoes").sort((a, b) => score(b) - score(a));
        shoes.concat(rest).slice(0, 7).forEach((r, i) => {
            r.is_trending = true;
            r.trend_num = i + 1;
        });
        return rows;
    }

    let catalogue = null;
    function loadCatalogue() {
        if (!catalogue) {
            const getJson = (url) => fetch(url).then((res) => {
                if (!res.ok) throw new Error("Products API " + res.status + " for " + url);
                return res.json();
            });
            catalogue = Promise.all([getJson(MAIN_URL), getJson(BRANDS_URL)]).then(([main, brands]) =>
                addFlags(
                    main.map(fromMain).concat(brands.map(fromBrand))
                        .filter(Boolean)
                        .sort((a, b) => a.id - b.id)
                )
            );
            // Let a later query retry if this load failed.
            catalogue.catch(() => { catalogue = null; });
        }
        return catalogue;
    }

    // The subset of the supabase-js query builder the pages use. Awaiting it
    // (or calling .then) resolves to { data, error } like supabase-js does.
    class ProductQuery {
        constructor() {
            this.filters = [];
            this.sorts = [];
            this.max = null;
        }
        select() { return this; }
        eq(column, value) {
            this.filters.push((r) => r[column] === value);
            return this;
        }
        in(column, values) {
            this.filters.push((r) => values.includes(r[column]));
            return this;
        }
        order(column, { ascending = true } = {}) {
            this.sorts.push({ column, dir: ascending ? 1 : -1 });
            return this;
        }
        limit(n) {
            this.max = n;
            return this;
        }
        run() {
            return loadCatalogue().then(
                (rows) => {
                    let data = rows.filter((r) => this.filters.every((f) => f(r)));
                    data.sort((a, b) => {
                        for (const { column, dir } of this.sorts) {
                            if (a[column] < b[column]) return -dir;
                            if (a[column] > b[column]) return dir;
                        }
                        return 0;
                    });
                    if (this.max !== null) data = data.slice(0, this.max);
                    // Copies, so a page can't change the shared catalogue.
                    return { data: data.map((r) => ({ ...r })), error: null };
                },
                (error) => ({ data: null, error })
            );
        }
        then(onFulfilled, onRejected) {
            return this.run().then(onFulfilled, onRejected);
        }
    }

    const supabaseFrom = supabase.from.bind(supabase);
    supabase.from = (table) => (table === "products" ? new ProductQuery() : supabaseFrom(table));
})();
