/**
 * Supermarket aisle for a shopping-list ingredient name.
 *
 * Matching is case-insensitive and uses whole words plus ordinary plurals
 * (tomato/tomatoes, leaf/leaves, chilli/chillies). A shorter word never matches
 * inside a longer one, so egg does not match eggplant and apple does not match
 * pineapple. Both the original wording and the cleaned name are considered;
 * the longer phrase wins. Pantry items are not assigned an aisle.
 */
import { normalizeIngredientForSearch } from "@/lib/retailer";

export const AISLE_ORDER = [
	"Fruit and veg",
	"Meat and fish",
	"Dairy and eggs",
	"Bakery",
	"Frozen",
	"Store cupboard",
	"Other",
] as const;

export type Aisle = (typeof AISLE_ORDER)[number];

export type ShoppingAisle = Exclude<Aisle, "Other">;

export const AISLE_KEYWORDS: Record<ShoppingAisle, readonly string[]> = {
	"Fruit and veg": [
		"apple", "banana", "orange", "lemon", "lime", "grape", "grapefruit", "pear", "peach",
		"nectarine", "plum", "apricot", "mango", "pineapple", "melon", "watermelon", "honeydew",
		"cantaloupe", "galia", "kiwi", "kiwifruit", "papaya", "passionfruit", "pomegranate",
		"fig", "rhubarb", "cherry", "strawberry", "raspberry", "blueberry", "blackberry",
		"gooseberry", "cranberry", "redcurrant", "blackcurrant", "whitecurrant", "damson",
		"greengage", "quince", "persimmon", "physalis", "lychee", "litchi", "guava", "coconut",
		"plantain", "satsuma", "clementine", "mandarin", "tangerine", "sharon", "berry",
		"fruit", "citrus", "red currant", "black currant", "horseradish",
		"tomato", "onion", "shallot", "garlic", "ginger", "galangal", "lemongrass", "potato",
		"carrot", "parsnip", "turnip", "swede", "rutabaga", "beetroot", "radish", "beet",
		"broccoli", "broccolini", "tenderstem", "cauliflower", "cabbage", "kale", "spinach",
		"lettuce", "rocket", "arugula", "watercress", "cress", "cucumber", "courgette",
		"zucchini", "aubergine", "eggplant", "pepper", "capsicum", "chilli", "chili", "chile",
		"jalapeño", "habanero", "mushroom", "shiitake", "portobello", "celery", "celeriac",
		"leek", "asparagus", "artichoke", "okra", "sweetcorn", "corn", "pea", "mangetout",
		"sprout", "avocado",
		"vegetable", "basil", "parsley", "coriander", "cilantro", "mint", "dill", "chive", "rosemary",
		"thyme", "sage", "tarragon", "marjoram", "chervil", "oregano", "herb", "salad",
		"fennel", "samphire", "kohlrabi", "pak choi", "bok choy", "bok choi", "cavolo",
		"radicchio", "chicory", "endive", "chard", "daikon", "mooli", "yam", "cassava",
		"pumpkin", "squash", "butternut", "marrow", "iceberg", "gem", "romaine", "cos",
		"chestnut", "scallion", "spring onion", "salad onion",
		"egg plant", "garlic clove", "green bean", "french bean", "runner bean", "broad bean",
		"fine bean", "string bean", "sugar snap", "snap pea", "mange tout", "curry leaf",
		"fresh turmeric", "cauliflower steak", "scotch bonnet", "bean sprout", "bell pepper",
		"cherry tomato", "beef tomato", "plum tomato", "sweet potato", "new potato",
		"baby corn", "corn cob", "brussels sprout", "red onion", "white onion", "brown onion",
		"banana shallot", "tenderstem broccoli", "cavolo nero", "pak choi", "choi sum",
		"lime leaf", "lemongrass", "root ginger", "fresh ginger",
	],
	"Meat and fish": [
		"chicken", "turkey", "duck", "goose", "geese", "poussin", "quail", "beef", "steak",
		"mince", "pork", "lamb", "mutton", "bacon", "ham", "gammon", "sausage", "chipolata",
		"chorizo", "salami", "pepperoni", "prosciutto", "pancetta", "lardon", "venison",
		"rabbit", "veal", "ox", "oxen", "oxtail", "liver", "kidney", "meatball", "burger",
		"hamburger", "cheeseburger", "rib", "loin", "brisket", "sirloin", "ribeye", "rump",
		"fillet", "shank", "hock", "trotter", "merguez", "nduja", "guanciale", "bresaola",
		"coppa", "mortadella", "frankfurter", "hotdog", "kielbasa", "pâté", "rasher", "breast",
		"thigh", "drumstick", "wing", "meat", "seafood", "salmon", "cod", "haddock", "prawn",
		"shrimp", "bass", "bream", "mackerel", "trout", "pollock", "coley", "plaice", "sole",
		"squid", "calamari", "octopus", "mussel", "clam", "cockle", "oyster", "crab", "lobster",
		"crayfish", "langoustine", "kipper", "herring", "monkfish", "hake", "tilapia",
		"swordfish", "gurnard", "whiting", "eel", "roe", "seabass", "whitebait", "fish",
		"serrano", "chorizo", "black pudding", "white pudding", "scotch egg", "hot dog",
		"smoked salmon", "king prawn", "sea bass", "sea bream", "lamb shank", "pork belly",
		"pork chop", "lamb chop", "beef mince", "chicken breast", "chicken thigh",
		"chicken wing", "streaky bacon", "back bacon", "bacon rasher",
	],
	"Dairy and eggs": [
		"milk", "butter", "cheese", "egg", "yogurt", "yoghurt", "cream", "crème fraîche",
		"mozzarella", "cheddar", "parmesan", "parmigiano", "feta", "halloumi", "ricotta",
		"mascarpone", "brie", "camembert", "stilton", "gouda", "edam", "gruyère", "emmental",
		"paneer", "manchego", "pecorino", "ghee", "kefir", "quark", "fromage", "buttermilk",
		"margarine", "labneh", "skyr", "lassi", "burrata", "provolone", "gorgonzola",
		"roquefort", "wensleydale", "jarlsberg", "comté", "taleggio", "ricotta", "cheesecake",
		"tzatziki",
	],
	Bakery: [
		"bread", "loaf", "baguette", "roll", "bun", "bap", "bagel", "croissant", "ciabatta",
		"focaccia", "sourdough", "brioche", "pitta", "pita", "naan", "chapati", "chapatti",
		"roti", "paratha", "tortilla", "wrap", "crumpet", "muffin", "teacake", "doughnut",
		"donut", "pancake", "scone", "bloomer", "pastry", "filo", "phyllo", "shortcrust",
		"puff", "pie", "pasty", "cake", "cupcake", "brownie", "pikelet", "dough", "brioche",
		"fresh yeast", "pain au chocolat", "hot dog bun", "burger bun", "hot cross bun",
		"garlic bread", "english muffin", "flatbread", "focaccia",
	],
	Frozen: [
		"ice", "gelato", "sorbet", "lolly", "chip", "fries", "pizza", "waffle", "scampi",
		"samosa", "bhaji", "pakora", "gyoza", "dumpling", "wonton", "pierogi", "nugget",
		"goujon", "edamame", "quorn", "ice cream", "fish finger", "fish cake", "fish stick",
		"fish pie", "hash brown", "spring roll", "egg roll", "onion ring", "yorkshire pudding",
		"potato waffle", "garlic dough ball",
	],
	"Store cupboard": [
		"pasta", "spaghetti", "linguine", "penne", "fusilli", "rigatoni", "farfalle",
		"macaroni", "tagliatelle", "fettuccine", "lasagne", "lasagna", "orzo", "ravioli",
		"tortellini", "noodle", "ramen", "udon", "soba", "vermicelli", "cannelloni",
		"pappardelle", "bucatini", "orecchiette", "gnocchi", "couscous", "bulgur", "bulgar",
		"burghul", "quinoa", "barley", "farro", "freekeh", "spelt", "buckwheat", "millet",
		"semolina", "polenta", "rice", "risotto", "arborio", "basmati", "jasmine", "oat",
		"porridge", "muesli", "granola", "cereal", "cornflake", "weetabix", "bran", "flour",
		"sugar", "honey", "syrup", "treacle", "molasses", "agave", "nectar", "yeast", "salt",
		"oil", "vinegar", "sauce", "ketchup", "mayo", "mayonnaise", "mustard", "stock",
		"broth", "bouillon", "gravy", "paste", "puree", "passata", "pesto", "harissa",
		"miso", "tahini", "soy", "soya", "tamari", "mirin", "sake", "shaoxing", "hoisin",
		"sriracha", "tabasco", "worcestershire", "gochujang", "kimchi", "sauerkraut",
		"wasabi", "nori", "seaweed", "wakame", "dashi", "caper", "gherkin", "pickle",
		"chutney", "relish", "olive", "jam", "marmalade", "conserve", "curd", "marmite",
		"vegemite", "bovril", "nutella", "chocolate", "cocoa", "cacao", "coffee", "tea",
		"matcha", "juice", "cordial", "lemonade", "cola", "coke", "soda", "tonic", "beer",
		"lager", "ale", "cider", "stout", "wine", "prosecco", "champagne", "sherry", "port",
		"brandy", "rum", "gin", "vodka", "whisky", "whiskey", "bourbon", "tequila", "bean",
		"lentil", "chickpea", "garbanzo", "cannellini", "borlotti", "haricot", "pinto",
		"dal", "daal", "dhal", "hummus", "houmous", "guacamole", "salsa", "tofu", "tempeh",
		"seitan", "almond", "walnut", "cashew", "pistachio", "pecan", "hazelnut", "macadamia",
		"peanut", "groundnut", "nut", "seed", "sesame", "sunflower", "poppy", "chia", "flax",
		"linseed", "breadcrumb", "crumb", "panko", "biscuit", "cookie", "digestive", "cracker",
		"crisp", "shortbread", "flapjack", "wafer", "pretzel", "popcorn", "oatcake",
		"crispbread", "stuffing", "suet", "lard", "dripping", "custard", "gelatine", "gelatin",
		"pectin", "cocoa", "vanilla", "cinnamon", "nutmeg", "clove", "cardamom", "cumin",
		"paprika", "turmeric", "cayenne", "saffron", "sumac", "allspice", "anise", "aniseed",
		"spice", "masala", "curry", "tandoori", "garam masala", "bay", "peppercorn",
		"sichuan", "szechuan", "powder", "granule", "flake", "mix", "icing", "fondant",
		"marzipan", "demerara", "muscovado", "bicarbonate", "bicarb", "cornflour", "cornstarch",
		"tapioca", "arrowroot", "yeast extract", "stock cube", "dessert", "jelly", "custard",
		"soup", "cup soup", "raisin", "sultana", "currant", "prune", "date", "medjool",
		"anchovy", "sardine", "pilchard", "tuna", "caviar", "spam", "corned beef",
		"mincemeat", "breadstick", "rice cake", "fig roll", "taco", "nacho", "toffee", "fudge",
		"salt & pepper", "salt and pepper",
		"shredded coconut", "coconut milk", "coconut cream", "coconut water", "condensed milk",
		"evaporated milk", "powdered milk", "dried milk", "milk powder", "peanut butter",
		"almond butter", "cashew butter", "nut butter", "apple butter", "cream of tartar",
		"custard cream", "salad cream", "chocolate chip", "tortilla chip", "banana chip",
		"black pepper", "white pepper", "cayenne pepper", "mixed herb", "bread stick",
		"oat cake", "water chestnut", "stem ginger", "tuna chunk", "orange squash",
		"lemon squash", "fruit squash", "applesauce", "apple sauce", "tomato ketchup",
		"fish sauce", "oyster sauce", "soy sauce", "egg noodle", "bread crumb", "breadcrumb",
		"desiccated coconut", "za'atar", "zaatar", "garam masala", "mixed spice", "five spice",
		"star anise", "smoked paprika", "chilli flake", "chilli powder", "curry powder",
		"garlic powder", "onion powder", "tomato puree", "tomato paste", "sunflower oil",
		"olive oil", "sesame oil", "vegetable oil", "coconut oil", "rapeseed", "groundnut oil",
		"balsamic", "dijon", "wholegrain mustard", "red wine vinegar", "rice vinegar",
		"chicken stock", "beef stock", "vegetable stock", "stock cube", "gravy granule",
		"baking powder", "bicarbonate of soda", "vanilla extract", "vanilla pod", "cocoa powder",
		"dark chocolate", "milk chocolate", "white chocolate", "cooking chocolate",
		"basmati rice", "jasmine rice", "risotto rice", "arborio rice", "pudding rice",
		"red lentil", "green lentil", "baked bean", "kidney bean", "butter bean", "black bean",
		"coffee bean", "borlotti bean", "cannellini bean", "haricot bean", "pinto bean",
		"soy bean", "soya bean", "black eyed bean", "self raising flour", "plain flour",
		"strong flour", "caster sugar", "icing sugar", "brown sugar", "golden syrup",
		"maple syrup", "black treacle", "tomato sauce", "pasta sauce", "brown sauce",
		"worcestershire sauce", "hot sauce", "cranberry sauce", "apple sauce", "soy sauce",
		"hoisin sauce", "teriyaki", "mirin", "rice wine", "shaoxing wine", "oyster sauce",
		"fish sauce", "honey", "jam", "marmalade", "peanut butter", "tahini", "miso paste",
		"curry paste", "tamarind", "tamarind paste", "rose harissa", "gochugaru", "ras el hanout",
		"berbere", "sumac", "zaatar", "fennel seed", "mustard seed", "coriander seed",
		"cumin seed", "cardamom pod", "cinnamon stick", "bay leaf", "dried herb", "mixed herb",
		"italian seasoning", "bouquet garni", "peppercorn", "black peppercorn", "sea salt",
		"table salt", "rock salt", "flaky salt", "stock pot", "bouillon cube", "gravy",
		"custard powder", "cornflour", "bread flour", "almond flour", "rice flour", "gram flour",
		"chickpea flour", "coconut flour", "oat flour", "rye flour", "wholemeal flour",
		"self-raising flour", "baking soda", "cream of tartar", "fast action yeast",
		"dried yeast", "cocoa", "drinking chocolate", "hot chocolate", "instant coffee",
		"ground coffee", "tea bag", "earl grey", "green tea", "camomile", "chamomile",
		"orange juice", "apple juice", "pineapple juice", "cranberry juice", "tomato juice",
		"lemon juice", "lime juice", "orange squash", "cordial", "squash drink", "cola",
		"lemonade", "tonic water", "soda water", "sparkling water", "coconut water",
		"red wine", "white wine", "cooking wine", "rice wine", "beer", "lager", "cider",
		"passata", "chopped tomato tin", "tinned tomato", "pesto", "salsa", "hummus",
		"couscous", "bulgur wheat", "quinoa", "polenta", "semolina", "tapioca", "arrowroot",
		"gelatine", "pectin", "marzipan", "fondant icing", "ready roll icing", "desiccated coconut",
		"shredded coconut", "coconut cream", "coconut milk", "condensed milk", "evaporated milk",
		"powdered milk", "dried milk", "stem ginger", "crystallised ginger", "stem ginger",
		"glacé cherry", "glace cherry", "mixed peel", "candied peel", "dried apricot",
		"dried cranberry", "dried fruit", "raisin", "sultana", "currant", "prune", "date",
		"fig roll", "rice cake", "oatcake", "breadstick", "crisp", "tortilla chip", "popcorn",
		"chocolate chip", "banana chip", "custard cream", "digestive biscuit", "cream cracker",
		"water biscuit", "ryvita", "crispbread", "stuffing mix", "breadcrumb", "panko breadcrumb",
		"dried pasta", "egg noodle", "rice noodle", "instant noodle", "lasagne sheet",
		"lasagna sheet", "cannelloni", "gnocchi", "risotto rice", "pudding", "jelly",
		"suet", "lard", "dripping", "vegetable shortening", "treacle", "golden syrup",
		"maple syrup", "agave", "honey", "jam", "marmalade", "lemon curd", "chocolate spread",
		"yeast extract", "marmite", "vegemite", "bovril", "nutella", "speculoos", "biscoff",
		"coffee", "tea", "cocoa powder", "vanilla", "almond extract", "vanilla essence",
		"spice", "herb jar", "seasoning", "stock", "gravy", "soup", "cup a soup",
		"baked bean", "kidney bean", "butter bean", "chickpea", "lentil", "black bean",
		"cannellini", "borlotti", "haricot", "pinto bean", "red lentil", "green lentil",
		"yellow split pea", "split pea", "mushy pea", "garden pea tin",
		"anchovy", "sardine", "pilchard", "tuna", "tuna chunk", "corned beef", "spam",
		"mincemeat", "suet", "stuffing", "sage and onion stuffing",
		"wine", "beer", "cider", "vinegar", "oil", "sauce", "paste", "puree", "powder",
		"flake", "seed", "nut", "bean", "flour", "sugar", "salt", "rice", "pasta", "noodle",
		"biscuit", "cracker", "crisp", "chocolate", "coffee", "tea", "juice", "honey",
		"jam", "mustard", "ketchup", "mayonnaise", "pickle", "chutney", "olive", "caper",
		"gherkin", "pesto", "passata", "soy", "miso", "tahini", "curry", "cumin", "paprika",
		"cinnamon", "nutmeg", "turmeric", "yeast", "cornflour", "breadcrumb", "popcorn",
		"peanut", "almond", "walnut", "cashew", "tuna", "sardine", "anchovy", "cereal",
		"oat", "porridge", "muesli", "granola", "couscous", "quinoa", "lentil", "chickpea",
		"tofu", "tempeh", "hummus", "salsa", "kimchi", "nori", "wasabi", "sriracha",
		"hoisin", "teriyaki", "mirin", "sake", "shaoxing", "gochujang", "harissa",
		"worcestershire", "tabasco", "dijon", "balsamic", "sesame", "sunflower",
		"rapeseed", "groundnut", "demerara", "muscovado", "treacle", "molasses", "syrup",
		"agave", "nectar", "gelatine", "pectin", "custard", "jelly", "suet", "lard",
		"marzipan", "fondant", "icing", "cocoa", "cacao", "vanilla", "saffron", "cardamom",
		"clove", "allspice", "cayenne", "sumac", "masala", "tandoori", "bay", "peppercorn",
		"anise", "chia", "flax", "linseed", "poppy", "pistachio", "pecan", "hazelnut",
		"macadamia", "date", "raisin", "sultana", "currant", "prune", "medjool",
		"breadstick", "pretzel", "wafer", "shortbread", "flapjack", "digestive", "cookie",
		"oatcake", "crispbread", "nacho", "taco", "polenta", "semolina", "tapioca",
		"arrowroot", "buckwheat", "millet", "spelt", "farro", "freekeh", "bulgur",
		"gnocchi", "ravioli", "tortellini", "lasagna", "lasagne", "spaghetti", "linguine",
		"penne", "fusilli", "rigatoni", "farfalle", "macaroni", "tagliatelle", "fettuccine",
		"orzo", "vermicelli", "ramen", "udon", "soba", "cannelloni", "pappardelle",
		"arborio", "basmati", "risotto", "pudding", "soup", "gravy", "bouillon", "broth",
		"ketchup", "mayo", "mayonnaise", "relish", "chutney", "pickle", "gherkin", "caper",
		"marmite", "vegemite", "bovril", "nutella", "biscoff", "speculoos", "marmalade",
		"conserve", "curd", "jam", "honey", "matcha", "camomile", "chamomile", "cola",
		"coke", "lemonade", "cordial", "soda", "tonic", "lager", "ale", "stout", "sherry",
		"port", "brandy", "rum", "gin", "vodka", "whisky", "whiskey", "bourbon", "tequila",
		"prosecco", "champagne", "cider", "beer", "wine", "mirin", "sake", "tamari",
		"seaweed", "wakame", "dashi", "kimchi", "sauerkraut", "wasabi", "nori", "salsa",
		"guacamole", "houmous", "hummus", "seitan", "tempeh", "tofu", "garbanzo", "dal",
		"daal", "dhal", "pinto", "haricot", "borlotti", "cannellini", "lentil", "chickpea",
		"spam", "pilchard", "sardine", "caviar", "mincemeat", "stuffing", "suet", "dripping",
		"lard", "custard", "gelatin", "gelatine", "pectin", "bicarbonate", "bicarb",
		"cornstarch", "cornflour", "cocoa", "coffee", "tea", "juice", "oil", "vinegar",
		"sauce", "paste", "puree", "flour", "sugar", "salt", "rice", "pasta", "noodle",
		"bean", "nut", "seed", "flake", "powder", "granule", "mix", "biscuit", "cracker",
		"crisp", "chocolate", "popcorn", "peanut", "almond", "yeast", "spice", "curry",
		"cumin", "paprika", "cinnamon", "paprika", "turmeric", "olive", "pickle", "jam",
		"honey", "mustard", "ketchup", "stock", "gravy", "soup", "cereal", "oat", "porridge",
		"muesli", "granola", "couscous", "quinoa", "breadcrumb", "panko", "cracker",
		"shortbread", "flapjack", "wafer", "pretzel", "nacho", "taco", "polenta",
		"raisin", "sultana", "currant", "prune", "date", "fig roll", "rice cake",
		"water chestnut", "stem ginger", "shredded coconut", "coconut milk", "coconut cream",
		"coconut water", "condensed milk", "evaporated milk", "powdered milk", "dried milk",
		"peanut butter", "almond butter", "cashew butter", "nut butter", "apple butter",
		"cream of tartar", "custard cream", "salad cream", "chocolate chip", "tortilla chip",
		"banana chip", "black pepper", "white pepper", "cayenne pepper", "mixed herb",
		"bread stick", "oat cake", "orange squash", "lemon squash", "fruit squash",
		"tuna chunk", "hot chocolate", "earl grey", "self-raising flour", "self raising flour",
		"plain flour", "bread flour", "cake mix", "pancake mix", "bread mix", "muffin mix",
		"crispy onion", "dried onion", "onion granule", "garlic granule", "garlic powder",
		"onion powder", "chilli flake", "chili flake", "chilli powder", "curry powder",
		"garam masala", "garam", "five spice", "mixed spice", "star anise", "bay leaf",
		"ground coriander", "ground cumin", "ground ginger", "ground cinnamon",
		"smoked paprika", "kashmiri", "gochugaru", "ras el hanout", "berbere", "za'atar",
		"zaatar", "sumac", "saffron", "cardamom", "clove", "allspice", "cayenne", "nutmeg",
		"cinnamon", "paprika", "cumin", "turmeric", "tandoori", "curry paste", "tikka paste",
		"tamarind", "miso", "tahini", "sriracha", "gochujang", "hoisin", "teriyaki",
		"oyster sauce", "fish sauce", "soy sauce", "worcestershire", "tabasco", "dijon",
		"balsamic vinegar", "malt vinegar", "cider vinegar", "red wine vinegar",
		"white wine vinegar", "rice vinegar", "sesame oil", "olive oil", "vegetable oil",
		"sunflower oil", "rapeseed oil", "coconut oil", "groundnut oil", "chilli oil",
		"avocado oil", "walnut oil", "truffle oil", "tomato puree", "tomato paste",
		"tomato passata", "sun dried tomato", "sundried tomato", "chopped tomato tin",
		"kidney bean", "butter bean", "baked bean", "black bean", "cannellini bean",
		"borlotti bean", "coffee bean", "soy bean", "mung bean", "aduki", "adzuki",
		"black eyed pea", "split pea", "mushy pea", "red lentil", "green lentil",
		"puy lentil", "yellow lentil", "chickpea", "egg noodle", "rice noodle", "udon noodle",
		"soba noodle", "ramen noodle", "lasagne sheet",
		"desiccated coconut", "creamed coconut", "coconut milk", "coconut cream",
		"condensed milk", "evaporated milk", "powdered milk", "milk powder", "dried milk",
		"stem ginger", "crystallised ginger", "glace cherry", "mixed peel", "dried apricot",
		"dried cranberry", "dried mango", "dried fig", "dried date", "medjool date",
		"fig roll", "rice cake", "oat cake", "oatcake", "breadstick", "bread stick",
		"cream cracker", "water biscuit", "digestive", "custard cream", "ginger nut biscuit",
		"rich tea", "shortbread", "flapjack", "popcorn", "tortilla chip", "banana chip",
		"chocolate chip", "cocoa powder", "drinking chocolate", "ginger nut",
		"vanilla extract", "vanilla pod", "vanilla essence", "almond extract", "orange extract",
		"lemon extract", "food colouring", "food coloring", "bicarbonate of soda",
		"baking powder", "baking soda", "cream of tartar", "fast action yeast", "dried yeast",
		"easy bake yeast", "cornflour", "cornstarch", "arrowroot", "tapioca", "gelatine leaf",
		"gelatine powder", "pectin", "marzipan", "fondant", "royal icing", "ready to roll icing",
		"icing sugar", "caster sugar", "granulated sugar", "demerara sugar", "muscovado sugar",
		"brown sugar", "coconut sugar", "golden syrup", "maple syrup", "black treacle",
		"agave nectar", "honey", "jam", "marmalade", "lemon curd", "orange curd",
		"chocolate spread", "peanut butter", "almond butter", "cashew butter", "nut butter",
		"apple butter", "speculoos", "biscoff", "marmite", "vegemite", "bovril", "nutella",
		"instant coffee", "ground coffee", "coffee bean", "tea bag", "earl grey", "green tea",
		"camomile tea", "chamomile tea", "hot chocolate", "cocoa", "drinking chocolate",
		"orange juice", "apple juice", "pineapple juice", "cranberry juice", "tomato juice",
		"lemon juice", "lime juice", "grape juice", "orange squash", "lemon squash",
		"fruit squash", "blackcurrant squash", "cordial", "lemonade", "cola", "tonic water",
		"soda water", "sparkling water", "coconut water", "ginger beer", "ginger ale",
		"red wine", "white wine", "rose wine", "cooking wine", "rice wine", "shaoxing",
		"mirin", "sake", "beer", "lager", "ale", "stout", "cider", "perry", "sherry", "port",
		"brandy", "rum", "gin", "vodka", "whisky", "whiskey", "bourbon", "prosecco",
		"champagne", "tequila", "marsala", "vermouth", "stock cube", "stock pot",
		"chicken stock", "beef stock", "vegetable stock", "fish stock", "lamb stock",
		"gravy granule", "gravy powder", "bouillon", "broth", "cup soup", "tomato soup",
		"soup", "passata", "pesto", "salsa", "tomato sauce", "pasta sauce", "brown sauce",
		"bbq sauce", "barbecue sauce", "hot sauce", "chilli sauce", "sweet chilli sauce",
		"cranberry sauce", "apple sauce", "applesauce", "mint sauce", "horseradish sauce",
		"tartare sauce", "seafood sauce", "salad cream", "salad dressing", "mayonnaise",
		"mayo", "ketchup", "mustard", "dijon", "english mustard", "wholegrain mustard",
		"american mustard", "vinegar", "balsamic", "malt vinegar", "cider vinegar",
		"red wine vinegar", "white wine vinegar", "rice vinegar", "sherry vinegar",
		"olive oil", "extra virgin olive oil", "vegetable oil", "sunflower oil",
		"rapeseed oil", "sesame oil", "coconut oil", "groundnut oil", "chilli oil",
		"avocado oil", "walnut oil", "truffle oil", "chilli crisp", "chilli oil",
		"soy sauce", "dark soy", "light soy", "tamari", "fish sauce", "oyster sauce",
		"hoisin", "teriyaki", "worcestershire", "tabasco", "sriracha", "gochujang",
		"gochugaru", "harissa", "rose harissa", "curry paste", "tikka masala", "tandoori paste",
		"massaman", "rendang", "laksa paste", "thai curry paste", "green curry paste",
		"red curry paste", "yellow curry paste", "miso", "tahini", "tamarind", "wasabi",
		"nori", "seaweed", "wakame", "dashi", "kimchi", "sauerkraut", "pickled onion",
		"pickled gherkin", "gherkin", "capers", "caper", "olive", "kalamata", "anchovy",
		"sardine", "pilchard", "tuna chunk", "tuna steak tin", "corned beef", "spam",
		"mincemeat", "suet", "stuffing", "breadcrumb", "panko", "dried fruit", "raisin",
		"sultana", "currant", "prune", "date", "medjool", "dried apricot", "dried fig",
		"dried cranberry", "dried mango", "glace cherry", "mixed peel", "stem ginger",
		"crystallised ginger", "desiccated coconut", "shredded coconut", "coconut milk",
		"coconut cream", "creamed coconut", "condensed milk", "evaporated milk",
		"powdered milk", "dried milk", "milk powder", "cream of tartar", "custard cream",
		"water chestnut", "bamboo shoot", "bamboo shoots", "palm heart", "hearts of palm",
		"artichoke heart jar", "sun-dried tomato", "sundried tomato", "tomato puree",
		"tomato paste", "garlic puree", "ginger puree", "garlic paste", "ginger paste",
		"chilli paste", "chili paste", "chipotle", "chipotle paste", "adobo", "jalapeño jar",
		"roasted pepper jar", "fig roll", "rice cake", "oatcake", "breadstick", "ryvita",
		"crispbread", "cream cracker", "water biscuit", "digestive biscuit", "rich tea",
		"shortbread", "flapjack", "ginger nut", "custard cream", "jammy dodger", "bourbon biscuit",
		"popcorn", "crisp", "tortilla chip", "banana chip", "chocolate chip", "pretzel",
		"bombay mix", "sev", "papadum", "poppadom", "prawn cracker", "rice cracker",
		"wasabi pea", "dried pea", "instant mash", "potato flake",
	],
};

type CompiledKeyword = {
	aisle: ShoppingAisle;
	parts: ReadonlyArray<ReadonlySet<string>>;
};

type Match = {
	aisle: ShoppingAisle;
	length: number;
	index: number;
};

const FORCE_FROZEN = new Set(["frozen", "quorn"]);

const FORCE_STORE = new Set([
	"tin", "tins", "tinned",
	"can", "cans", "canned",
	"jar", "jars", "jarred",
	"pickled", "pickling",
	"brine", "brined",
]);

/** Prep that turns a fresh produce match into a packet from the store cupboard. */
const DRIED_MARKERS = new Set([
	"dried",
	"ground",
	"powder",
	"powdered",
	"granule",
	"granules",
	"flake",
	"flakes",
	"flaked",
	"desiccated",
	"dehydrated",
	"toasted",
]);

function fold(value: string): string {
	return value.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
}

function tokenize(value: string): string[] {
	return fold(value).split(/[^a-z0-9]+/).filter(Boolean);
}

/** Ordinary plurals only. Never a prefix of a longer word. */
function pluralForms(raw: string): string[] {
	const word = fold(raw);
	if (!word) return [];
	const forms = new Set<string>([word]);
	if (word.length < 2 || word.endsWith("s")) return [...forms];

	const previous = word[word.length - 2] ?? "";
	if (word.endsWith("y") && !"aeiou".includes(previous)) {
		forms.add(`${word.slice(0, -1)}ies`);
	} else if (word.endsWith("y")) {
		forms.add(`${word}s`);
	} else if (word.endsWith("fe")) {
		forms.add(`${word.slice(0, -2)}ves`);
	} else if (word.endsWith("f")) {
		forms.add(`${word.slice(0, -1)}ves`);
		forms.add(`${word}s`);
	} else if (/(?:s|x|z|ch|sh|o)$/.test(word)) {
		forms.add(`${word}es`);
		if (word.endsWith("o")) forms.add(`${word}s`);
	} else if (word.endsWith("i")) {
		forms.add(`${word}s`);
		forms.add(`${word}es`);
	} else {
		forms.add(`${word}s`);
	}
	return [...forms];
}

function keywordParts(keyword: string): Array<ReadonlySet<string>> {
	return tokenize(keyword).map((part) => new Set(pluralForms(part)));
}

const COMPILED: CompiledKeyword[] = [];
{
	const seen = new Set<string>();
	for (const aisle of AISLE_ORDER) {
		if (aisle === "Other") continue;
		for (const keyword of AISLE_KEYWORDS[aisle]) {
			const parts = keywordParts(keyword);
			if (parts.length === 0) continue;
			const id = `${aisle}\0${parts.map((part) => [...part][0]).join(" ")}`;
			if (seen.has(id)) continue;
			seen.add(id);
			COMPILED.push({ aisle, parts });
		}
	}
}

function phraseAt(words: readonly string[], parts: ReadonlyArray<ReadonlySet<string>>, index: number): boolean {
	if (index < 0 || index + parts.length > words.length) return false;
	for (let j = 0; j < parts.length; j++) {
		if (!parts[j].has(words[index + j])) return false;
	}
	return true;
}

function bestIn(words: readonly string[]): Match | null {
	let best: Match | null = null;
	for (const entry of COMPILED) {
		const length = entry.parts.length;
		if (length === 0 || length > words.length) continue;
		for (let index = 0; index <= words.length - length; index++) {
			if (!phraseAt(words, entry.parts, index)) continue;
			if (!best || length > best.length || (length === best.length && index > best.index)) {
				best = { aisle: entry.aisle, length, index };
			}
		}
	}
	return best;
}

function prefer(left: Match | null, right: Match | null): Match | null {
	if (!left) return right;
	if (!right) return left;
	if (right.length !== left.length) return right.length > left.length ? right : left;
	return right.index > left.index ? right : left;
}

/** True when `keyword` occurs as a whole word or plural stem in `text`. */
export function textHasKeyword(text: string, keyword: string): boolean {
	const words = tokenize(text);
	const parts = keywordParts(keyword);
	if (parts.length === 0 || parts.length > words.length) return false;
	for (let index = 0; index <= words.length - parts.length; index++) {
		if (phraseAt(words, parts, index)) return true;
	}
	return false;
}

export function aisleForIngredient(name: string): Aisle {
	if (typeof name !== "string" || name.trim() === "") return "Other";
	const originalWords = tokenize(name);
	if (originalWords.some((word) => FORCE_FROZEN.has(word))) return "Frozen";
	if (originalWords.some((word) => FORCE_STORE.has(word))) return "Store cupboard";

	const normalizedWords = tokenize(normalizeIngredientForSearch(name));
	const match = prefer(bestIn(originalWords), bestIn(normalizedWords));
	if (!match) return "Other";
	if (match.aisle === "Fruit and veg" && originalWords.some((word) => DRIED_MARKERS.has(word))) {
		return "Store cupboard";
	}
	return match.aisle;
}

export type AisleGroup<T> = {
	aisle: Aisle;
	items: T[];
};

/** Non-pantry items grouped in aisle order. Empty aisles are omitted. Pantry stays separate. */
export function groupShoppingList<T extends { name: string; isPantry: boolean }>(
	items: readonly T[],
): { aisles: AisleGroup<T>[]; pantryItems: T[] } {
	const pantryItems: T[] = [];
	const buckets = new Map<Aisle, T[]>(AISLE_ORDER.map((aisle) => [aisle, []]));
	for (const item of items) {
		if (item.isPantry) {
			pantryItems.push(item);
			continue;
		}
		const aisle = aisleForIngredient(item.name);
		buckets.get(aisle)?.push(item);
	}
	const aisles = AISLE_ORDER
		.map((aisle) => ({ aisle, items: buckets.get(aisle) ?? [] }))
		.filter((group) => group.items.length > 0);
	return { aisles, pantryItems };
}
