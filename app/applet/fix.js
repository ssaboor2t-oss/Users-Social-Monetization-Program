const fs = require('fs');
const file = './src/components/EarnDashboard.tsx';
let content = fs.readFileSync(file, 'utf8');
content = content.replace(
  'Today: {walletState.todayCompletedTasks}',
  'Today: {typeof walletState.todayCompletedTasks === \'number\' ? walletState.todayCompletedTasks : (typeof walletState.todayCompletedTasks === \'object\' && walletState.todayCompletedTasks !== null ? Object.keys(walletState.todayCompletedTasks).length : 0)}'
);
fs.writeFileSync(file, content, 'utf8');
console.log('Fixed EarnDashboard.tsx successfully');
