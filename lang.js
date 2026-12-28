/* Home page language: English / हिन्दी / मराठी. Each line is [English, Hindi, Marathi]. */
(function () {
  var T = [
  ['Home','होम','मुख्यपृष्ठ'],['About','हमारे बारे में','आमच्याबद्दल'],['Meet the Team','हमारी टीम','आमची टीम'],['Contact','संपर्क','संपर्क'],['Login','लॉगिन','लॉगिन'],['My plan','मेरा प्लान','माझा प्लॅन'],
  ['Personalised wellness, made simple','आपके लिए सेहत, आसान तरीके से','तुमच्यासाठी आरोग्य, सोप्या पद्धतीने'],
  ['Eat, move and breathe','खाएँ, चलें और साँस लें','खा, हालचाल करा आणि श्वास घ्या'],['the way your body needs.','जैसा आपके शरीर को चाहिए।','तुमच्या शरीराला हवे तसे.'],
  ['CareMate builds a diet, yoga and meditation plan around your health condition, food preference and daily routine, in about a minute.','CareMate लगभग एक मिनट में आपकी सेहत, खाने की पसंद और दिनचर्या के अनुसार आहार, योग और ध्यान का प्लान बनाता है।','CareMate सुमारे एका मिनिटात तुमची आरोग्य स्थिती, आहाराची आवड आणि दिनचर्येनुसार आहार, योग आणि ध्यानाचा प्लॅन तयार करते.'],
  ['Get my plan','मेरा प्लान बनाएँ','माझा प्लॅन मिळवा'],['Continue to my plan','मेरे प्लान पर जाएँ','माझ्या प्लॅनकडे जा'],['See how it works','देखें यह कैसे काम करता है','हे कसे चालते ते पाहा'],
  ['Easy daily plans','आसान दैनिक प्लान','सोपे दैनंदिन प्लॅन'],['Indian meal options','भारतीय भोजन के विकल्प','भारतीय जेवणाचे पर्याय'],['Never replaces your doctor','डॉक्टर का विकल्प नहीं','डॉक्टरांचा पर्याय नाही'],['Guided by a qualified dietitian','योग्य डाइटीशियन के मार्गदर्शन में','पात्र आहारतज्ज्ञांच्या मार्गदर्शनाखाली'],
  ['Conditions supported','स्थितियाँ शामिल','आरोग्य स्थिती समाविष्ट'],['Care areas in one place','देखभाल के क्षेत्र एक जगह','काळजीची क्षेत्रे एकाच ठिकाणी'],['Daily meals planned','रोज़ के भोजन तय','रोजची जेवणे ठरलेली'],['To set up your profile','प्रोफ़ाइल बनाने का समय','प्रोफाइल तयार करण्याचा वेळ'],
  ['How it works','यह कैसे काम करता है','हे कसे चालते'],['Your plan in three easy steps','तीन आसान कदमों में आपका प्लान','तीन सोप्या पायऱ्यांमध्ये तुमचा प्लॅन'],['No long forms, no confusing charts. Just answer a few questions and start.','न लंबे फ़ॉर्म, न उलझे चार्ट। कुछ सवालों के जवाब दें और शुरू करें।','लांबलचक फॉर्म नाहीत, गोंधळात टाकणारे तक्ते नाहीत. काही प्रश्नांची उत्तरे द्या आणि सुरू करा.'],
  ['Create your account','अपना खाता बनाएँ','तुमचे खाते तयार करा'],['Register or log in with your email in a few seconds.','कुछ ही सेकंड में अपने ईमेल से रजिस्टर या लॉगिन करें।','काही सेकंदांत तुमच्या ईमेलने नोंदणी किंवा लॉगिन करा.'],
  ['Tell us about you','अपने बारे में बताएँ','स्वतःबद्दल सांगा'],['Add your age, weight, food preference and health condition.','अपनी उम्र, वज़न, खाने की पसंद और सेहत की स्थिति भरें।','तुमचे वय, वजन, आहाराची आवड आणि आरोग्य स्थिती भरा.'],
  ['Follow your plan','अपना प्लान अपनाएँ','तुमचा प्लॅन पाळा'],['Get your diet, yoga and wellness routine with videos to learn from.','आहार, योग और वेलनेस रूटीन पाएँ, सीखने के लिए वीडियो के साथ।','आहार, योग आणि वेलनेस दिनक्रम मिळवा, शिकण्यासाठी व्हिडिओंसह.'],
  ['What you get','आपको क्या मिलेगा','तुम्हाला काय मिळेल'],['Everything for a healthier routine','सेहतमंद दिनचर्या के लिए सब कुछ','निरोगी दिनचर्येसाठी सर्व काही'],['Pick the areas you need. CareMate shows only what you choose.','अपनी ज़रूरत के क्षेत्र चुनें। CareMate वही दिखाता है जो आप चुनते हैं।','तुम्हाला हवी ती क्षेत्रे निवडा. CareMate फक्त तुम्ही निवडलेलेच दाखवते.'],
  ['Diet Plan','आहार प्लान','आहार प्लॅन'],['Yoga','योग','योग'],['Meditation & Stress Relief','ध्यान और तनाव से राहत','ध्यान आणि तणावमुक्ती'],['Progress Tracking','प्रगति पर नज़र','प्रगतीचा मागोवा'],['Reminders','रिमाइंडर','स्मरणपत्रे'],['Condition Info','स्थिति की जानकारी','आरोग्य स्थितीची माहिती'],
  ['Simple Indian meals matched to your food preference and condition.','आपकी पसंद और स्थिति के अनुसार सादा भारतीय भोजन।','तुमची आवड आणि स्थितीनुसार साधे भारतीय जेवण.'],['Poses chosen for your condition, with time guidance and safety notes.','आपकी स्थिति के लिए चुने आसन, समय और सावधानी के साथ।','तुमच्या स्थितीसाठी निवडलेली आसने, वेळ आणि सुरक्षा सूचनांसह.'],['Short daily breathing and calm practices you can keep up.','रोज़ के छोटे श्वास और शांति अभ्यास जो आप निभा सकें।','रोजचे छोटे श्वसन आणि शांतता सराव, जे सहज जमतील.'],['A daily checklist and a progress bar to keep you on track.','रोज़ की चेकलिस्ट और प्रगति पट्टी आपको सही राह पर रखती है।','रोजची यादी आणि प्रगती पट्टी तुम्हाला मार्गावर ठेवते.'],['Set your own times for water, meals, yoga and meditation.','पानी, भोजन, योग और ध्यान का समय खुद तय करें।','पाणी, जेवण, योग आणि ध्यानाच्या वेळा स्वतः ठरवा.'],['Easy written guides about your condition.','आपकी स्थिति पर आसान लिखित जानकारी।','तुमच्या स्थितीबद्दल सोपी लेखी माहिती.'],
  ['Diabetes','मधुमेह','मधुमेह'],['Blood sugar','रक्त शर्करा','रक्तातील साखर'],['Hypertension','उच्च रक्तचाप','उच्च रक्तदाब'],['Hypotension','निम्न रक्तचाप','कमी रक्तदाब'],['Thyroid','थायरॉइड','थायरॉईड'],['Pregnancy & lactation','गर्भावस्था और स्तनपान','गर्भधारणा आणि स्तनपान'],['Child health','बाल स्वास्थ्य','बाल आरोग्य'],['Anaemia','खून की कमी','रक्तक्षय'],['Arthritis & bone health','गठिया और हड्डियाँ','संधिवात आणि हाडे'],['Low immunity','कम रोग-प्रतिरोधक क्षमता','कमी रोगप्रतिकारशक्ती'],['Kidney stone','गुर्दे की पथरी','मुतखडा'],['Detox therapy','डिटॉक्स थेरेपी','डिटॉक्स थेरपी'],['Cancer malnutrition','कैंसर में कुपोषण','कर्करोगातील कुपोषण'],['Obesity management','मोटापा नियंत्रण','लठ्ठपणा नियंत्रण'],['Weight gain','वज़न बढ़ाना','वजन वाढवणे'],
  ['Health is a journey, not a race. Start with one healthy meal today and let every small step count.','सेहत एक सफ़र है, दौड़ नहीं। आज एक पौष्टिक भोजन से शुरू करें और हर छोटे कदम को मायने दें।','आरोग्य हा प्रवास आहे, शर्यत नाही. आज एका पौष्टिक जेवणाने सुरुवात करा आणि प्रत्येक छोट्या पावलाला महत्त्व द्या.'],['Your wellness journey begins here','आपका सेहत का सफ़र यहीं से शुरू होता है','तुमचा आरोग्य प्रवास इथून सुरू होतो'],
  ['About CareMate','CareMate के बारे में','CareMate बद्दल'],['Healthy habits, shaped around you','आपके अनुसार सेहतमंद आदतें','तुमच्यानुसार निरोगी सवयी'],['Why we built it','हमने इसे क्यों बनाया','आम्ही हे का बनवले'],['Meet your dietitian','अपनी डाइटीशियन से मिलें','तुमच्या आहारतज्ज्ञांना भेटा'],['Verified dietitian','सत्यापित डाइटीशियन','सत्यापित आहारतज्ज्ञ'],['View credentials & card','योग्यता और कार्ड देखें','पात्रता आणि कार्ड पाहा'],['Ask a question','सवाल पूछें','प्रश्न विचारा'],
  ['Contact us','संपर्क करें','संपर्क करा'],['We’d love to hear from you','हमें आपसे सुनकर खुशी होगी','तुमचे म्हणणे ऐकायला आम्हाला आवडेल'],['Questions, feedback or ideas? Send us a message and we will reply soon.','सवाल, सुझाव या विचार? हमें संदेश भेजें, हम जल्द जवाब देंगे।','प्रश्न, अभिप्राय किंवा कल्पना? आम्हाला संदेश पाठवा, आम्ही लवकरच उत्तर देऊ.'],
  ['Send a message','संदेश भेजें','संदेश पाठवा'],['Send message','संदेश भेजें','संदेश पाठवा'],['Your name','आपका नाम','तुमचे नाव'],['Email','ईमेल','ईमेल'],['Topic','विषय','विषय'],['Message','संदेश','संदेश'],['Location','स्थान','ठिकाण'],['Diet questions','आहार से जुड़े सवाल','आहाराबद्दल प्रश्न']
  ];
  var idx = {}; T.forEach(function (r) { idx[r[0]] = r; });
  var nav = document.querySelector('header nav ul'); if (!nav) return;
  document.querySelectorAll('.hp-tag').forEach(function (t) { t.setAttribute('data-name', t.textContent.trim()); });
  var nodes = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), n;
  while ((n = walk.nextNode())) {
    var key = n.nodeValue.replace(/\s+/g, ' ').trim(), p = n.parentNode;
    if (!idx[key] || p.closest('script,style,.hp-modal')) continue;
    if (p.tagName === 'OPTION') p.value = p.value;                       // the Contact form still sends the English topic
    nodes.push([n, n.nodeValue, idx[key]]);
  }
  var li = document.createElement('li');
  li.innerHTML = '<select aria-label="Language" style="font:inherit;padding:6px 10px;border-radius:100px;border:1px solid #cfe3e4;background:#fff;color:#031716"><option value="0">English</option><option value="1">हिन्दी</option><option value="2">मराठी</option></select>';
  nav.insertBefore(li, nav.lastElementChild);
  var sel = li.firstChild;
  function apply(i) {
    nodes.forEach(function (x) { var v = x[1]; x[0].nodeValue = i ? v.match(/^\s*/)[0] + x[2][i] + v.match(/\s*$/)[0] : v; });
    document.documentElement.lang = ['en', 'hi', 'mr'][i];
  }
  var saved = 0; try { saved = +localStorage.getItem('cmLang') || 0; } catch (e) {}
  sel.value = saved; if (saved) apply(saved);
  sel.addEventListener('change', function () { apply(+sel.value); try { localStorage.setItem('cmLang', sel.value); } catch (e) {} });
})();
