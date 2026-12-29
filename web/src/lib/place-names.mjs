// @ts-check
// Countries, cities and remote work in the languages of European boards ("Deutschland", "Wien", "Homeoffice"). A
// location_filter is written in English, so without these such a board would never match it, and a search for "munich" would not
// find München.
//
// A keyword that is one member of a group matches all of them. Members are in lower case, as scan.mjs compares them, and
// also without accents, because boards drop those ("Munchen"). Only names that cannot mean another place are listed.

/** @type {ReadonlyArray<readonly string[]>} */
const LOCATION_NAME_GROUPS = Object.freeze([
  // countries
  ['germany', 'deutschland', 'allemagne', 'alemania', 'germania', 'duitsland', 'tyskland', 'niemcy', 'alemanha'],
  ['austria', 'österreich', 'osterreich', 'autriche', 'oostenrijk', 'österrike', 'osterrike', 'áustria', 'austria', 'ausztria'],
  ['switzerland', 'schweiz', 'suisse', 'suiza', 'svizzera', 'zwitserland', 'schweiz', 'szwajcaria', 'suíça', 'suica'],
  ['spain', 'spanien', 'españa', 'espana', 'espagne', 'spagna', 'espanha', 'spanje', 'hiszpania'],
  ['france', 'frankreich', 'francia', 'frankrijk', 'frankrike', 'francja', 'frança', 'franca'],
  ['italy', 'italien', 'italia', 'italie', 'italië', 'italie', 'włochy', 'wlochy', 'itália'],
  ['netherlands', 'niederlande', 'países bajos', 'paises bajos', 'pays-bas', 'pays bas', 'paesi bassi', 'nederland', 'nederländerna', 'nederlanderna', 'holandia', 'países baixos', 'paises baixos'],
  ['belgium', 'belgien', 'bélgica', 'belgica', 'belgique', 'belgio', 'belgië', 'belgie', 'belgia'],
  ['sweden', 'schweden', 'suecia', 'suède', 'suede', 'svezia', 'zweden', 'sverige', 'szwecja', 'suécia', 'suecia'],
  ['poland', 'polen', 'polonia', 'pologne', 'polska', 'polônia', 'polonia'],
  ['portugal', 'portugal', 'portogallo', 'portugalia'],
  ['denmark', 'dänemark', 'danemark', 'dinamarca', 'danimarca', 'denemarken', 'danmark', 'dania'],
  ['norway', 'norwegen', 'noruega', 'norvège', 'norvege', 'norvegia', 'noorwegen', 'norge', 'norwegia'],
  ['finland', 'finnland', 'finlandia', 'finlande', 'finlândia', 'finlandia', 'finland', 'suomi', 'finlandia'],
  ['ireland', 'irland', 'irlanda', 'irlande', 'ierland', 'irlandia'],
  ['czech republic', 'czechia', 'tschechien', 'república checa', 'republica checa', 'république tchèque', 'republique tcheque', 'repubblica ceca', 'tsjechië', 'tsjechie', 'tjeckien', 'czechy', 'česko', 'cesko'],
  ['united kingdom', 'vereinigtes königreich', 'vereinigtes konigreich', 'reino unido', 'royaume-uni', 'royaume uni', 'regno unito', 'verenigd koninkrijk', 'storbritannien', 'wielka brytania'],
  ['greece', 'griechenland', 'grecia', 'grèce', 'grece', 'griekenland', 'grekland', 'grecja', 'grécia'],
  ['hungary', 'ungarn', 'hungría', 'hungria', 'hongrie', 'ungheria', 'hongarije', 'ungern', 'węgry', 'wegry', 'magyarország', 'magyarorszag'],
  ['romania', 'rumänien', 'rumanien', 'rumania', 'roumanie', 'romênia', 'romenia', 'roemenië', 'roemenie', 'rumänien', 'rumunia', 'românia'],
  ['brazil', 'brasilien', 'brasil', 'brésil', 'bresil', 'brasile', 'brazilië', 'brazilie', 'brazylia'],
  ['japan', '日本'],
  ['china', '中国'],
  ['south korea', '대한민국', '한국', 'corée du sud', 'südkorea', 'corea del sur'],
  ['saudi arabia', 'ksa', 'السعودية', 'arabie saoudite', 'arabia saudita', 'saudi-arabien'],
  ['united arab emirates', 'uae', 'الإمارات', 'émirats arabes unis', 'emirats arabes unis', 'emiratos árabes unidos', 'emiratos arabes unidos'],
  ['egypt', 'مصر', 'égypte', 'egypte', 'egipto', 'ägypten'],
  ['morocco', 'المغرب', 'maroc', 'marruecos', 'marokko', 'marrocos'],
  ['turkey', 'türkiye', 'turkiye', 'türkei', 'turquie', 'turquía', 'turquia'],
  ['taiwan', '台灣', '台湾'],
  // cities
  ['munich', 'münchen', 'munchen', 'muenchen', 'monaco di baviera', 'múnich', 'munique', 'monachium'],
  ['cologne', 'köln', 'koln', 'koeln', 'colonia', 'colonge', 'keulen', 'kolonia'],
  ['vienna', 'wien', 'viena', 'vienne', 'vienna', 'wenen', 'wiedeń', 'wieden'],
  ['zurich', 'zürich', 'zuerich', 'zúrich', 'zurigo', 'zurique'],
  ['geneva', 'genf', 'genève', 'geneve', 'ginebra', 'ginevra', 'genebra', 'genewa'],
  ['nuremberg', 'nürnberg', 'nurnberg', 'nuernberg', 'norimberga', 'núremberg', 'nuremberga', 'norymberga'],
  ['prague', 'prag', 'praga', 'praha', 'praag'],
  ['warsaw', 'warschau', 'varsovia', 'varsovie', 'varsavia', 'warschau', 'warszawa', 'varsóvia', 'varsovia'],
  ['krakow', 'kraków', 'cracow', 'krakau', 'cracovia', 'cracovie', 'cracóvia', 'krakau'],
  ['lisbon', 'lissabon', 'lisboa', 'lisbonne', 'lisbona'],
  ['milan', 'mailand', 'milán', 'milan', 'milano', 'mediolan', 'milão', 'milao'],
  ['rome', 'roma', 'rzym'],
  ['turin', 'turin', 'turín', 'torino', 'turijn', 'turyn'],
  ['florence', 'florenz', 'florencia', 'firenze', 'florentie', 'florencja', 'florença', 'florenca'],
  ['copenhagen', 'kopenhagen', 'copenhague', 'copenaghen', 'köpenhamn', 'kopenhamn', 'kopenhaga', 'københavn', 'kobenhavn'],
  ['brussels', 'brüssel', 'brussel', 'bruselas', 'bruxelles', 'bruxelas', 'bruksela'],
  ['gothenburg', 'göteborg', 'goteborg', 'gotemburgo', 'göteborg', 'goteborg', 'gotenburg'],
  ['the hague', 'den haag', 'la haya', 'la haye', "l'aia"],
  ['seville', 'sevilla', 'séville', 'seville', 'siviglia', 'sevilha', 'sewilla'],
  ['luxembourg', 'luxemburg', 'luxemburgo', 'lussemburgo', 'luksemburg'],
  ['frankfurt', 'frankfurt am main', 'francfort', 'francoforte', 'frankfurt a. m.', 'frankfurt a.m.'],
  ['hanover', 'hannover'],
  ['dusseldorf', 'düsseldorf', 'duesseldorf'],
  ['bruges', 'brügge', 'brugge', 'brujas', 'bruges'],
  ['ghent', 'gent', 'gante'],
  ['leuven', 'louvain'],
  ['basel', 'bâle', 'basilea'],
  ['bern', 'berne', 'berna'],
  ['strasbourg', 'straßburg', 'strassburg', 'estrasburgo'],
  ['naples', 'napoli', 'neapel', 'nápoles', 'napoles'],
  ['venice', 'venezia', 'venedig', 'venecia', 'venise'],
  ['genoa', 'genova', 'genua', 'gênes'],
  ['wroclaw', 'wrocław', 'breslau'],
  ['lodz', 'łódź', 'łodz'],
  ['antwerp', 'antwerpen', 'amberes', 'anvers', 'anversa', 'antuérpia', 'antuerpia'],
  // in the letters of the country
  ['tokyo', '東京', '東京都', 'tōkyō', 'tokio', 'tokyo-to'],
  ['cape town', 'kaapstad', 'kapstadt', 'le cap', 'ciudad del cabo'],
  ['johannesburg', 'joburg', 'jo’burg', "jo'burg", 'jhb'],
  ['pretoria', 'tshwane'],
  ['porto', 'oporto'],
  ['south africa', 'suid-afrika', 'südafrika', 'afrique du sud', 'sudáfrica', 'zuid-afrika'],
  ['osaka', '大阪'],
  ['kyoto', '京都'],
  ['beijing', '北京'],
  ['shanghai', '上海'],
  ['shenzhen', '深圳'],
  ['seoul', '서울'],
  ['taipei', '台北', '臺北'],
  ['hong kong', '香港'],
  ['singapore', '新加坡'],
  ['riyadh', 'riyad', 'ar riyad', 'ar riyadh', 'ar-riyadh', 'al riyadh', 'riad', 'الرياض'],
  ['jeddah', 'jiddah', 'jedda', 'djeddah', 'جدة'],
  ['dammam', 'ad dammam', 'الدمام'],
  ['dubai', 'dubayy', 'dubaï', 'dubái', 'دبي'],
  ['abu dhabi', 'abu zaby', 'abu zabi', 'abou dabi', 'abu dabi', 'أبو ظبي', 'أبوظبي'],
  ['doha', 'ad dawhah', 'الدوحة'],
  ['cairo', 'al qahirah', 'le caire', 'el cairo', 'kairo', 'القاهرة'],
  ['beirut', 'beyrouth', 'bayrut', 'بيروت'],
  ['casablanca', 'ad dar al bayda', 'الدار البيضاء'],
  ['tel aviv', 'tel-aviv', 'תל אביב'],
  ['istanbul', 'i\u0307stanbul', 'estambul'], // the first letter of İstanbul in lower case
  ['izmir', 'i\u0307zmir'],
  ['athens', 'αθήνα', 'athina', 'athen', 'atenas', 'athènes', 'athenes', 'atene', 'ateny'],
  ['kyiv', 'kiev', 'kiew', 'київ'],
  ['bucharest', 'bucurești', 'bucuresti', 'bukarest', 'bucarest', 'bucareste'],
  ['belgrade', 'beograd', 'belgrad', 'belgrado', 'београд'],
  ['sofia', 'софия'],
  ['ho chi minh city', 'ho chi minh', 'hồ chí minh', 'hcmc', 'tp hcm', 'tphcm', 'saigon'],
  ['hanoi', 'hà nội', 'ha noi'],
  // in Irish, as some boards there write it
  ['dublin', 'baile átha cliath', 'baile atha cliath'],
  ['cork', 'corcaigh'],
  ['galway', 'gaillimh'],
  ['limerick', 'luimneach'],
  // the new name and the old one
  ['bengaluru', 'bangalore', 'blr', 'banglore'],
  ['pune', 'poona', 'पुणे'],
  ['gurugram', 'gurgaon'],
  ['mumbai', 'bombay'],
  ['kolkata', 'calcutta'],
  ['chennai', 'madras'],
  ['kozhikode', 'calicut'],
  ['puducherry', 'pondicherry'],
  ['kochi', 'cochin'],
  ['thiruvananthapuram', 'trivandrum'],
  ['mysuru', 'mysore'],
  ['mangaluru', 'mangalore'],
  ['visakhapatnam', 'vizag'],
  // work arrangement: the generic "remote" allow token
  ['remote', 'homeoffice', 'home office', 'home-office', 'telearbeit', 'remoto', 'teletrabajo', 'teletrabalho', 'trabajo remoto', 'trabalho remoto', 'télétravail', 'teletravail', 'à distance', 'a distance', 'lavoro da remoto', 'da remoto', 'thuiswerk', 'thuiswerken', 'op afstand', 'distansarbete', 'hemarbete', 'på distans', 'pa distans', 'praca zdalna', 'zdalnie'],
]);

/**
 * The towns and the parts of a city that a post names in place of the city itself, for the cities people pick most. The city comes first, by
 * its English name. Only names that hardly mean another place: no "Richmond" and no "Mitte". The cities of the US are in engine/lib/us-metros.mjs.
 */
const AREAS = `
bengaluru|whitefield|electronic city|koramangala|indiranagar|hsr layout|marathahalli|bellandur|hebbal|yelahanka|sarjapur|mahadevapura|devanahalli|jayanagar|bommanahalli|btm layout|jp nagar|manyata|manyata tech park|kadubeesanahalli|kundalahalli|brookefield|cv raman nagar|domlur|ulsoor|halasuru|rajajinagar|malleshwaram|malleswaram|banashankari|basavanagudi|bannerghatta|electronics city|kr puram|nagawara|thanisandra|jigani|peenya|varthur
hyderabad|hitec city|hitech city|gachibowli|madhapur|kondapur|secunderabad|nanakramguda|kukatpally|begumpet|hi-tech city|hi tech city|manikonda|jubilee hills|banjara hills|miyapur|ameerpet|raidurg|raidurgam|kokapet|shamshabad|pocharam
delhi|ncr|new delhi|gurugram|gurgaon|noida|greater noida|ghaziabad|faridabad|okhla|connaught place|nehru place|aerocity|jasola|vasant kunj|lajpat nagar
gurugram|ncr|delhi|new delhi|noida|manesar|faridabad|udyog vihar|cyber city, gurugram|golf course road|sohna road|imt manesar
noida|ncr|greater noida|delhi|new delhi|ghaziabad|gurugram|gurgaon
mumbai|navi mumbai|thane|andheri|powai|bandra|airoli|vikhroli|goregaon|lower parel|malad|ghansoli|vashi|worli|bkc|bandra kurla complex|kurla|chembur|mulund|ghatkopar|kanjurmarg|jogeshwari|kandivali|borivali|nariman point|dadar|seepz|belapur|turbhe|mahape|rabale|nerul|kharghar|wagle estate
pune|hinjewadi|hinjawadi|kharadi|magarpatta|viman nagar|baner|hadapsar|pimpri|chinchwad|wakad|yerwada|aundh|balewadi|bavdhan|koregaon park|kalyani nagar|kothrud|pashan|phursungi|fursungi|talawade|chakan|eon it park|pimple saudagar|nigdi|bhosari|mundhwa|wagholi|tathawade
chennai|guindy|siruseri|sholinganallur|taramani|tharamani|perungudi|ambattur|porur|velachery|thoraipakkam|tidel park|sriperumbudur|nungambakkam|t nagar|t. nagar|anna nagar|adyar|navalur|karapakkam|ekkattuthangal|teynampet|pallavaram|tambaram|nandambakkam
kolkata|rajarhat|howrah|new town kolkata|salt lake kolkata
ahmedabad|gandhinagar|gift city
kochi|kakkanad|infopark|ernakulam
munich|unterföhring|garching|ismaning|unterhaching|ottobrunn|planegg|martinsried|gräfelfing|grünwald|oberhaching|aschheim|taufkirchen|neubiberg|germering|dachau|freising|puchheim|gilching|oberpfaffenhofen|hallbergmoos|poing|vaterstetten
berlin|potsdam|adlershof|teltow|schönefeld|hennigsdorf|kleinmachnow|kreuzberg|charlottenburg|friedrichshain|prenzlauer berg
hamburg|norderstedt|ahrensburg|hafencity
frankfurt|eschborn|offenbach|bad homburg|neu-isenburg|kronberg|oberursel|bad vilbel|dreieich|sulzbach (taunus)|hattersheim|kelsterbach|mainz|wiesbaden|darmstadt|rüsselsheim
stuttgart|böblingen|sindelfingen|leinfelden-echterdingen|leinfelden|ludwigsburg|esslingen|fellbach|leonberg|waiblingen|ditzingen|gerlingen|renningen|filderstadt|ostfildern
cologne|leverkusen|hürth|frechen|bergisch gladbach|troisdorf|bonn|brühl
dusseldorf|ratingen|neuss|meerbusch|hilden|erkrath
nuremberg|erlangen|fürth|herzogenaurach
zurich|dübendorf|schlieren|wallisellen|opfikon|glattbrugg|kloten|rüschlikon|thalwil|dietikon|winterthur|zug
london|croydon|canary wharf|shoreditch|hammersmith|uxbridge|westminster|islington|southwark|wembley|kings cross|king's cross|farringdon|holborn|stockley park|brentford|kingston upon thames
manchester|salford|stockport|trafford|mediacity|mediacityuk|altrincham|oldham|bolton|rochdale|wilmslow|alderley park|ashton-under-lyne
leeds|bradford|wakefield|harrogate|pudsey|morley|castleford|huddersfield
birmingham|solihull|wolverhampton|west bromwich|walsall
bristol|filton|bradley stoke|portishead|bath
newcastle|gateshead|north shields|cramlington
liverpool|birkenhead|bootle|wirral|speke
glasgow|paisley|clydebank|east kilbride
edinburgh|leith|livingston, west lothian|south queensferry
dublin|sandyford|dún laoghaire|blanchardstown|leopardstown|citywest|ballsbridge|swords, co. dublin
paris|idf|la défense|boulogne-billancourt|levallois-perret|levallois|issy-les-moulineaux|saint-denis|neuilly-sur-seine|courbevoie|puteaux|nanterre|montreuil|rueil-malmaison|clichy|saint-ouen|ivry-sur-seine|vélizy-villacoublay|vélizy|massy|saclay|palaiseau|guyancourt|saint-quentin-en-yvelines|malakoff|montrouge|île-de-france|ile de france
lyon|villeurbanne|écully|limonest|vénissieux|dardilly
toulouse|blagnac|labège|colomiers|ramonville
madrid|alcobendas|pozuelo de alarcón|pozuelo|las rozas|tres cantos|getafe|leganés|san sebastián de los reyes|alcorcón|boadilla del monte
barcelona|l'hospitalet|hospitalet de llobregat|sant cugat|cornellà|badalona|esplugues|el prat de llobregat|sant joan despí
lisbon|oeiras|amadora|cascais|almada|sintra|carnaxide|porto salvo|paço de arcos|alfragide|linda-a-velha
porto|matosinhos|maia|vila nova de gaia|leça da palmeira|leça do balio
milan|assago|sesto san giovanni|segrate|cernusco sul naviglio|san donato milanese|cinisello balsamo|agrate brianza|vimercate|basiglio|rozzano
amsterdam|amstelveen|hoofddorp|schiphol|diemen|zaandam|duivendrecht|haarlem|badhoevedorp
rotterdam|schiedam|capelle aan den ijssel|barendrecht|delft|vlaardingen|dordrecht|spijkenisse
the hague|rijswijk|zoetermeer|delft|leidschendam|voorburg
eindhoven|veldhoven|best, netherlands|waalre
brussels|zaventem|diegem|machelen|anderlecht|vilvoorde|la hulpe|braine-l'alleud|leuven|mechelen
copenhagen|ballerup|lyngby|søborg|hellerup|glostrup|frederiksberg|ørestad|gladsaxe
stockholm|solna|kista|sundbyberg|bromma
oslo|lysaker|fornebu|sandvika
helsinki|espoo|vantaa
gdansk|gdynia|sopot
warsaw|piaseczno|pruszków|mokotów|ochota|służewiec|ursynów|żoliborz
lagos|ikeja|lekki|victoria island|ikoyi|yaba|surulere|ajah|ikorodu|apapa|oshodi|gbagada|ogba|agege|festac|ilupeju|maryland, lagos
abuja|wuse|maitama|garki|gwarinpa|jabi|utako
nairobi|westlands|kilimani|upper hill
johannesburg|sandton|midrand|randburg|rosebank|roodepoort|bryanston|centurion|fourways|bedfordview|kempton park|germiston|illovo|melrose arch|woodmead|sunninghill|rivonia|braamfontein|isando|modderfontein|edenvale|boksburg|benoni
cape town|century city|bellville|claremont, cape town|woodstock, cape town|stellenbosch|sea point|v&a waterfront|durbanville|brackenfell|milnerton|montague gardens|somerset west|tygervalley|observatory, cape town
cairo|giza|new cairo|smart village|nasr city|maadi|sheikh zayed city
são paulo|barueri|alphaville|osasco|guarulhos|santo andré|são bernardo do campo|são caetano do sul|diadema|cotia|taboão da serra|santana de parnaíba|vila olímpia|itaim bibi|faria lima|berrini|tamboré|brooklin|pinheiros|vila madalena|moema|avenida paulista|av. paulista|chácara santo antônio|santo amaro|morumbi|butantã|mooca|tatuapé|vila mariana
rio de janeiro|niterói|barra da tijuca|duque de caxias|nova iguaçu|botafogo
belo horizonte|nova lima|contagem|betim
campinas|hortolândia|sumaré|valinhos|vinhedo|jaguariúna|indaiatuba|paulínia
porto alegre|canoas|são leopoldo|novo hamburgo|gravataí
curitiba|são josé dos pinhais|colombo, pr
florianópolis|palhoça|são josé, sc|são josé - sc
recife|olinda|jaboatão dos guararapes
mexico city|cdmx|ciudad de méxico|naucalpan|tlalnepantla|polanco|álvaro obregón|cuajimalpa|roma norte|condesa|insurgentes|paseo de la reforma|coyoacán|tlalpan|lomas de chapultepec|interlomas|huixquilucan|iztapalapa|azcapotzalco|xochimilco
monterrey|san pedro garza garcía|apodaca|santa catarina, nuevo león
guadalajara|zapopan|tlaquepaque
buenos aires|caba|vicente lópez|san isidro|olivos|martínez, buenos aires|puerto madero|microcentro|villa crespo|parque patricios
santiago|las condes|providencia|huechuraba|vitacura
toronto|gta|mississauga|markham|north york|scarborough|vaughan|brampton|richmond hill|etobicoke|oakville
vancouver|burnaby|north vancouver|coquitlam|richmond, bc|surrey, bc
montreal|montréal|laval, qc|longueuil|saint-laurent|brossard
sydney|parramatta|north sydney|macquarie park|chatswood|north ryde|surry hills|barangaroo|pyrmont
melbourne|docklands|southbank|mulgrave|clayton, vic|cremorne|richmond, vic
singapore|jurong|one-north|changi|tampines|woodlands, singapore
manila|ncr|makati|taguig|bgc|bonifacio global city|quezon city|pasig|mandaluyong|ortigas|pasay|muntinlupa|alabang|metro manila|parañaque|las piñas|marikina|caloocan|eastwood city|mckinley hill|rockwell center
jakarta|tangerang|bsd city|depok|bekasi|jaksel|jakpus|jakbar|jaktim|jakut|sudirman|scbd|mega kuningan|rasuna said|kemang|senayan|menteng|kebayoran|tebet|slipi|kelapa gading|pondok indah|tb simatupang|tangsel
kuala lumpur|klang valley|petaling jaya|cyberjaya|subang jaya|shah alam|puchong|bangsar
tel aviv|herzliya|ramat gan|petah tikva|bnei brak|givatayim|ra'anana|raanana|holon|hod hasharon
islamabad|rawalpindi
dubai|dxb|difc|jebel ali|business bay|jumeirah lakes towers|deira|al quoz|jafza|al barsha
riyadh|olaya|king abdullah financial district|kafd
tokyo|chiyoda|chuo-ku|minato-ku|minato city|shinjuku|bunkyo|taito-ku|sumida-ku|koto-ku|shinagawa|meguro|ota-ku|setagaya|shibuya|nakano-ku|suginami|toshima-ku|kita-ku|arakawa-ku|itabashi|nerima|adachi-ku|katsushika|edogawa|千代田区|中央区|港区|新宿区|文京区|台東区|墨田区|江東区|品川区|目黒区|大田区|世田谷区|渋谷区|中野区|杉並区|豊島区|北区|荒川区|板橋区|練馬区|足立区|葛飾区|江戸川区|roppongi|marunouchi|otemachi|ebisu|akihabara|ginza|toranomon|nihonbashi|ikebukuro|akasaka|harajuku|odaiba|gotanda|shimbashi|六本木|丸の内|大手町|恵比寿|秋葉原|銀座|虎ノ門|池袋|赤坂|五反田|新橋|yokohama|kawasaki|横浜|川崎|横浜市|川崎市
osaka|umeda|namba|shinsaibashi|yodoyabashi|梅田|難波|心斎橋|淀屋橋|新大阪|kobe|sakai|suita|toyonaka
seoul|gangnam|seocho|yeouido|seongsu|songpa|mapo-gu|jongno|yeongdeungpo|guro-gu|geumcheon|pangyo|bundang|강남|강남구|서초|서초구|여의도|성수|성수동|송파|송파구|마포|마포구|종로|종로구|영등포|영등포구|판교|판교역|incheon|seongnam|suwon|인천|성남|수원
bandung|cimahi|dago, bandung
bangkok|sathorn|silom|sukhumvit|asoke|phrom phong|rama 9|chatuchak|huai khwang|สาทร|สีลม|สุขุมวิท
ho chi minh city|quận 1|quận 7|tân bình|thủ đức|bình thạnh|phú nhuận
hanoi|cầu giấy|ba đình|đống đa|nam từ liêm|thanh xuân|hoàn kiếm
istanbul|levent|maslak|şişli|beşiktaş|ataşehir|kadıköy|ümraniye|kozyatağı|kağıthane
krakow|zabłocie|podgórze|bonarka|zabierzów|balice
bogotá|chapinero|usaquén
medellín|el poblado|envigado|sabaneta|itagüí
lima|miraflores|san isidro, lima|santiago de surco|la molina|san borja
durban|umhlanga|la lucia|westville|pinetown
mannheim|ludwigshafen|heidelberg|walldorf|weinheim|viernheim|schwetzingen
reading|bracknell|wokingham|winnersh|theale
basel|allschwil|muttenz|pratteln|münchenstein|birsfelden
geneva|meyrin|carouge|vernier|plan-les-ouates|lancy
lausanne|ecublens|renens|épalinges|crissier
utrecht|nieuwegein|zeist|de bilt|bunnik|houten|maarssen
katowice|gliwice|sosnowiec|zabrze|chorzów|tychy
bilbao|barakaldo|getxo|zamudio|derio|leioa|erandio
valencia|paterna|burjassot
kitchener|waterloo|cambridge, on|guelph
waterloo|kitchener|guelph
hong kong|kowloon|kwun tong|tsim sha tsui|wan chai|quarry bay|sha tin
pretoria|centurion|menlyn|lynnwood|hatfield, pretoria|midrand|irene, pretoria
`.trim().split("\n").map((line) => line.split("|"));

const dedupe = (/** @type {readonly string[]} */ names) => [...new Set(names)];

/** @type {Map<string, readonly string[]>} */
const GROUP_BY_NAME = new Map();
for (const raw of LOCATION_NAME_GROUPS) {
  const group = dedupe(raw);
  for (const name of group) {
    // A name in two groups keeps its first one.
    if (!GROUP_BY_NAME.has(name)) GROUP_BY_NAME.set(name, group);
  }
}

/**
 * Every spelling of the place or idea a keyword names, the keyword itself first.
 * @param {string} keyword
 * @returns {readonly string[]}
 */
export function locationNameVariants(keyword) {
  const key = keyword.trim().toLowerCase();
  const group = GROUP_BY_NAME.get(key);
  if (!group) return [keyword];
  return [keyword, ...group.filter((n) => n !== key)];
}

/** The one name that all spellings of a place share, or the place as it is written. @param {string} place */
export const placeName = (place) => GROUP_BY_NAME.get(place.trim().toLowerCase())?.[0] ?? place;

const plain = (/** @type {string} */ text) => text.normalize("NFKD").replace(/\p{M}/gu, "").replace(/ø/g, "o");
/** As boards type it: "Unterföhring", "Unterfohring" and "Unterfoehring". @param {string} name */
const typed = (name) => dedupe([name, plain(name), plain(name.replace(/[äöü]/g, (letter) => `${plain(letter)}e`))]);
const cityKey = (/** @type {string} */ city) => plain(placeName(city).toLowerCase());
const AROUND = new Map(AREAS.map(([city, ...others]) => [cityKey(city), dedupe(others.flatMap(typed))]));

/** What a post can name in place of this city, or nothing for a city I have no list for: "Munich" is also Unterföhring. @param {string} city @returns {readonly string[]} */
export const aroundCity = (city) => AROUND.get(cityKey(city)) ?? [];
/** Each place in a list above, with its city. The list of jobs asks for the place of thousands, so it is made once. @type {Map<string, { city: string, name: string }[]> | undefined} */
let within;
/** The cities this place is in, beside or itself, each by its main name: "Noida" is around Delhi and Gurugram. @param {string} place */
export const areasWith = (place) => {
  within ??= Map.groupBy([...AROUND].flatMap(([city, names]) => names.map((name) => ({ city, name: plain(name) }))), ({ name }) => name);
  const [key, found] = [cityKey(place), within.get(plain(place.toLowerCase())) ?? []];
  return [...AROUND.keys()].filter((city) => city === key || found.some((one) => one.city === city));
};
