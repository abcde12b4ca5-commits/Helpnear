HOW TO UPLOAD (GitHub website)
1. Unzip this file on your computer first. GitHub cannot read a .zip.
2. In your repository: Add file > Upload files. Drag the unzipped folders (docs, firebase, functions, src, tests, worker) and package.json.
3. Upload the three dot-*.txt files, then rename each one on GitHub (pencil icon > file name):
   dot-gitignore.txt -> .gitignore
   dot-firebaserc.txt -> .firebaserc   (also change REPLACE_WITH_FIREBASE_PROJECT_ID inside it)
   dot-env.example.txt -> .env.example
4. IMPORTANT: the Post form change (exact minute, 20-character details) needs BOTH the site files and firebase/firestore.rules.
   Publish the rules too (Firebase console > Firestore > Rules, or firebase deploy --only firestore:rules). Run npm run test:rules first.
   If you upload only the site, a request with a time under 30 minutes ahead or details under 30 characters is still refused by the OLD rules.
