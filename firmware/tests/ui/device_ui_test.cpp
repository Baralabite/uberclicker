#include "device_ui.h"
#include "tbeam_supreme.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>
#include <string>
using namespace device_ui;
struct Harness {
  Controller ui; uint32_t now=100;
  Harness(){ui.poll(false,false,now);}
  Action level(bool a,bool b,uint32_t delay=30){now+=delay;return ui.poll(a,b,now);}
  Action tap(unsigned b){level(b==0,b==1);level(b==0,b==1);level(false,false);return level(false,false);}
  Action both(){level(true,true);level(true,true);level(false,false);return level(false,false);}
  void radioStatus(){both();for(unsigned i=0;i<4;++i)tap(0);tap(1);assert(ui.view()==View::Receivers);}
  void resetChoice(){both();tap(0);tap(0);tap(0);tap(1);assert(ui.view()==View::ResetChoice&&ui.selection()==0);}
  void armReset(){resetChoice();tap(0);tap(1);assert(ui.view()==View::ResetArmed);}
};
static void peer(Snapshot &s,unsigned i,ReceiverState state,bool fresh,int rssi){
  auto &p=s.receivers[i];p.paired=true;p.state=state;p.fresh=fresh;p.signalValid=true;p.rssiDbm=rssi;
  snprintf(p.deviceId,sizeof(p.deviceId),"aabbccdd%04u",i+1);snprintf(p.name,sizeof(p.name),"Receiver %u",i+1);
}
static Snapshot roster(unsigned count=3){
  Snapshot s;s.battery=Battery::High;s.batteryPercent=85;strcpy(s.deviceName,"0A8F");s.receiverRosterKnown=true;s.linkMonitoringAvailable=true;
  for(unsigned i=0;i<count;++i)peer(s,i,ReceiverState::Connected,true,-70-int(i)*4);
  return s;
}
static void save(const char *dir,const char *name,const Controller &ui){
  Frame f;ui.render(f);FILE *out=fopen((std::string(dir)+"/"+name+".pbm").c_str(),"wb");assert(out);
  fprintf(out,"P4\n200 200\n");assert(fwrite(f.pixels,1,Frame::Bytes,out)==Frame::Bytes);fclose(out);
}
static void picture(const char *dir,const char *name,const Snapshot &s){Harness h;h.ui.setSnapshot(s);save(dir,name,h.ui);}
static void testUnpairedHome(Role role) {
  Harness h;
  Snapshot s = roster(0);
  s.role = role;
  s.linkMonitoringAvailable = false;
  s.needsRadioKey = true;
  h.ui.setSnapshot(s);
  Frame unpaired;
  h.ui.render(unpaired);
  assert(h.ui.view() == View::Home && !h.ui.cuesPaused());
  if (role == Role::Tx) {
    assert(h.tap(0) == Action::Previous && h.tap(1) == Action::Next);
  }
  h.both();
  assert(h.ui.view() == View::Menu && h.tap(1) == Action::OpenRadioPairing);
  s.radioPairing = radio_pairing::State::Searching;
  h.ui.setSnapshot(s);
  assert(h.ui.cuesPaused() && h.tap(0) == Action::CloseRadioPairing);
  s.radioPairing = radio_pairing::State::Off;
  h.ui.setSnapshot(s);
  assert(h.ui.view() == View::Home && !h.ui.cuesPaused());

  s.needsRadioKey = false;
  h.ui.setSnapshot(s);
  Frame paired;
  h.ui.render(paired);
  // Only the status bar may change when a key is added.
  constexpr unsigned body = 35 * Frame::Width / 8;
  assert(!memcmp(unpaired.pixels + body, paired.pixels + body, Frame::Bytes - body));
  if (role == Role::Tx) {
    assert(memcmp(unpaired.pixels, paired.pixels, body));
  }
}
int main(int argc,char **argv){
  testUnpairedHome(Role::Tx);
  testUnpairedHome(Role::Rx);
  using radio_pairing::State;
  using tbeam_supreme::released;
  assert(released(false,State::Off,500)==Action::SelectNext);
  assert(released(false,State::Off,1500)==Action::OpenSetup);
  assert(released(true,State::Off,3500)==Action::CloseSetup);
  assert(released(false,State::Off,3000)==Action::OpenRadioPairing);
  assert(released(false,State::Compare,999)==Action::CloseRadioPairing);
  assert(released(false,State::Compare,1000)==Action::ConfirmRadioPairing);
  assert(released(false,State::Saved,100)==Action::CloseRadioPairing);
  assert(released(false,State::Off,6000)==Action::OpenUpdates);
  assert(released(false,State::Off,100,ota_update::State::Idle)==Action::CheckUpdate);
  assert(released(false,State::Off,100,ota_update::State::Available)==Action::CloseUpdates);
  assert(released(false,State::Off,1000,ota_update::State::Available)==Action::InstallUpdate);
  assert(released(false,State::Off,1000,ota_update::State::Installing)==Action::None);
  Harness updates;updates.both();for(unsigned i=0;i<5;++i)updates.tap(0);assert(updates.tap(1)==Action::OpenUpdates);
  Harness rxUpdates;Snapshot rxUpdate;rxUpdate.role=Role::Rx;rxUpdates.ui.setSnapshot(rxUpdate);
  rxUpdates.both();for(unsigned i=0;i<3;++i)rxUpdates.tap(0);assert(rxUpdates.tap(1)==Action::OpenUpdates);
  Harness a;assert(a.level(true,false)==Action::None);assert(a.level(true,false,5000)==Action::None);
  a.level(false,false);assert(a.level(false,false)==Action::Previous);assert(a.tap(1)==Action::Next);
  Harness cloudLink;Snapshot cloud;cloud.cloudEnabled=true;cloud.wifiConnected=true;strcpy(cloud.cloudCode,"ABCD2345");cloudLink.ui.setSnapshot(cloud);
  Frame linking;cloudLink.ui.render(linking);assert(!cloudLink.ui.cuesPaused()&&cloudLink.tap(1)==Action::Next);
  cloud.cloudCode[0]=0;cloudLink.ui.setSnapshot(cloud);Frame linked;cloudLink.ui.render(linked);
  assert(memcmp(linking.pixels,linked.pixels,Frame::Bytes));
  cloudLink.both();cloudLink.tap(0);cloudLink.tap(0);assert(cloudLink.tap(1)==Action::None&&cloudLink.ui.view()==View::CloudPairing&&cloudLink.ui.cuesPaused());
  Frame cloudWaiting;cloudLink.ui.render(cloudWaiting);assert(cloudLink.tap(0)==Action::RetryCloud);
  strcpy(cloud.cloudCode,"ABCD2345");cloudLink.ui.setSnapshot(cloud);Frame code;cloudLink.ui.render(code);
  assert(memcmp(cloudWaiting.pixels,code.pixels,Frame::Bytes)&&cloudLink.tap(0)==Action::None);
  cloud.cloudCode[0]=0;cloud.cloudLinked=true;cloudLink.ui.setSnapshot(cloud);Frame accountLinked;cloudLink.ui.render(accountLinked);
  assert(memcmp(code.pixels,accountLinked.pixels,Frame::Bytes)&&cloudLink.tap(0)==Action::None);
  assert(cloudLink.tap(1)==Action::None&&cloudLink.ui.view()==View::Menu&&cloudLink.ui.selection()==2);
  cloudLink.tap(1);cloud.cloudLinked=false;cloud.wifiConnected=false;cloudLink.ui.setSnapshot(cloud);
  assert(cloudLink.tap(0)==Action::None&&cloudLink.ui.view()==View::CloudPairing);
  cloudLink.both();assert(cloudLink.ui.view()==View::Home&&!cloudLink.ui.cuesPaused());
  Harness bounce;bounce.level(true,false);bounce.level(false,false,5);assert(bounce.level(false,false)==Action::None);
  Controller startup;assert(startup.poll(true,false,0)==Action::None);assert(startup.poll(false,false,100)==Action::None);assert(startup.poll(false,false,130)==Action::None);
  Harness chord;chord.level(true,false);chord.level(true,false);chord.level(true,true,5);chord.level(false,true,5);chord.level(false,true);chord.level(false,false);
  assert(chord.level(false,false)==Action::None&&chord.ui.view()==View::Home);
  chord.both();assert(chord.ui.view()==View::Menu&&chord.ui.cuesPaused());
  assert(chord.tap(1)==Action::OpenRadioPairing&&chord.ui.view()==View::RadioPairing);
  Snapshot radio;
  radio.radioPairing=radio_pairing::State::Searching;
  chord.ui.setSnapshot(radio);
  assert(chord.ui.cuesPaused()&&chord.tap(1)==Action::None);
  radio.radioPairing=radio_pairing::State::Compare;
  radio.comparisonCode=42137;
  chord.ui.setSnapshot(radio);
  assert(chord.tap(1)==Action::ConfirmRadioPairing&&chord.ui.cuesPaused());
  assert(chord.tap(0)==Action::CloseRadioPairing);
  chord.ui.setSnapshot(Snapshot{});
  assert(!chord.ui.cuesPaused());
  chord.radioStatus();
  assert(chord.tap(0)==Action::None);assert(chord.tap(1)==Action::None&&chord.ui.view()==View::Menu);
  chord.tap(0);assert(chord.tap(1)==Action::OpenSetup&&chord.ui.view()==View::Setup);
  for (auto role : {Role::Tx, Role::Rx}) {
    Harness menu;
    Snapshot device;
    device.role = role;
    menu.ui.setSnapshot(device);
    menu.both();
    const unsigned lightRow = role == Role::Tx ? 6 : 5;
    for (unsigned i = 0; i < lightRow; ++i) menu.tap(0);
    assert(menu.tap(1) == Action::ToggleBacklight && menu.ui.selection() == lightRow);
    Frame off, on;
    menu.ui.render(off);
    device.backlight = true;
    menu.ui.setSnapshot(device);
    menu.ui.render(on);
    assert(memcmp(off.pixels, on.pixels, Frame::Bytes) != 0);
    assert(menu.tap(1) == Action::ToggleBacklight);
    menu.tap(0);
    assert(menu.ui.selection() == 0);
    menu.both();
    assert(menu.ui.view() == View::Home);
  }
  Snapshot rx;rx.role=Role::Rx;Harness receiver;receiver.ui.setSnapshot(rx);assert(receiver.tap(0)==Action::None&&receiver.tap(1)==Action::None);
  Snapshot heard=roster(2);heard.role=Role::Rx;receiver.ui.setSnapshot(heard);assert(receiver.tap(0)==Action::SelectPrevious&&receiver.tap(1)==Action::SelectNext);
  receiver.both();assert(receiver.tap(1)==Action::OpenRadioPairing);
  radio.role=Role::Rx;
  receiver.ui.setSnapshot(radio);
  assert(receiver.tap(1)==Action::ConfirmRadioPairing&&receiver.both()==Action::CloseRadioPairing);
  receiver.ui.setSnapshot(rx);
  receiver.both();receiver.tap(0);assert(receiver.tap(1)==Action::OpenSetup);assert(receiver.tap(0)==Action::CloseSetup);
  Harness recentList;Snapshot recent=roster(8);recent.role=Role::Rx;
  recentList.ui.setSnapshot(recent);Frame firstPage;recentList.ui.render(firstPage);
  strcpy(recent.receivers[7].name,"Last transmitter");recentList.ui.setSnapshot(recent);Frame hiddenEntry;recentList.ui.render(hiddenEntry);
  assert(!memcmp(firstPage.pixels,hiddenEntry.pixels,Frame::Bytes));
  strcpy(recent.cueReceiverId,recent.receivers[7].deviceId);recent.receivers[7].lastSeenSeconds=30;
  recentList.ui.setSnapshot(recent);Frame selectedPage;recentList.ui.render(selectedPage);
  assert(memcmp(firstPage.pixels,selectedPage.pixels,Frame::Bytes)); // Selection exposes entries beyond the first page.
  recent.receivers[7].lastSeenSeconds=31;recentList.ui.setSnapshot(recent);Frame later;recentList.ui.render(later);
  assert(memcmp(selectedPage.pixels,later.pixels,Frame::Bytes)); // The visible age updates from the radio snapshot.
  Harness singleTx;Snapshot single=roster(0);single.role=Role::Rx;
  peer(single,5,ReceiverState::Connected,true,-70);strcpy(single.receivers[5].name,"Main stage");
  single.receivers[5].lastSeenSeconds=9;singleTx.ui.setSnapshot(single);Frame single9;singleTx.ui.render(single9);
  single.receivers[5].lastSeenSeconds=10;singleTx.ui.setSnapshot(single);Frame single10;singleTx.ui.render(single10);
  assert(memcmp(single9.pixels,single10.pixels,Frame::Bytes));
  assert(!memcmp(single9.pixels,single10.pixels,180*25)); // Only Last Seen changes beneath the large name.
  strcpy(single.cueReceiverId,single.receivers[5].deviceId);singleTx.ui.setSnapshot(single);Frame singleSelected;singleTx.ui.render(singleSelected);
  assert(!memcmp(single10.pixels+35*25,singleSelected.pixels+35*25,145*25)); // Single TX has no list highlight.
  for(const char *name:{"John Board","ABCDEFGHIJKLMNOPQRSTUVWX","A B C D E F G H I J K L M N O P",""}) {
    strcpy(single.receivers[5].name,name);singleTx.ui.setSnapshot(single);Frame fitted;singleTx.ui.render(fitted);
    assert(memcmp(singleSelected.pixels,fitted.pixels,180*25));
    assert(!memcmp(singleSelected.pixels+44*25,fitted.pixels+44*25,26*25)); // Receiving heading is independent of the name.
    assert(!memcmp(singleSelected.pixels+180*25,fitted.pixels+180*25,20*25)); // Names never overlap the age.
    for(unsigned y=35;y<180;++y)for(unsigned x=0;x<200;++x)
      if(fitted.pixels[y*25+x/8]&(128>>(x%8)))assert(x>=12&&x<188&&y>=44&&y<172);
  }
  strcpy(single.receivers[5].name,"Main stage");
  peer(single,0,ReceiverState::Connected,true,-80);singleTx.ui.setSnapshot(single);Frame multiple;singleTx.ui.render(multiple);
  assert(memcmp(singleSelected.pixels,multiple.pixels,Frame::Bytes));
  single.receivers[0].fresh=false;singleTx.ui.setSnapshot(single);Frame backToSingle;singleTx.ui.render(backToSingle);
  assert(!memcmp(singleSelected.pixels,backToSingle.pixels,Frame::Bytes)); // Expiring a second TX restores the large name.
  single.receivers[5].fresh=false;singleTx.ui.setSnapshot(single);Frame waiting;singleTx.ui.render(waiting);
  single.receivers[5].saved=true;
  singleTx.ui.setSnapshot(single);Frame offline;singleTx.ui.render(offline);
  assert(memcmp(offline.pixels,waiting.pixels,Frame::Bytes));
  single.receivers[5].checkPreset=true;
  singleTx.ui.setSnapshot(single);Frame mismatch;singleTx.ui.render(mismatch);
  assert(memcmp(offline.pixels,mismatch.pixels,Frame::Bytes));
  assert(singleTx.tap(1)==Action::SelectNext && !singleTx.ui.cuesPaused());
  single=Snapshot{};single.role=Role::Rx;singleTx.ui.setSnapshot(single);Frame emptyRx;singleTx.ui.render(emptyRx);
  assert(!memcmp(waiting.pixels+35*25,emptyRx.pixels+35*25,165*25));
  single.bluetooth = output_safety::BluetoothStatus::Ready;
  singleTx.ui.setSnapshot(single);Frame bluetoothReady;singleTx.ui.render(bluetoothReady);
  single.bluetooth = output_safety::BluetoothStatus::Failed;
  singleTx.ui.setSnapshot(single);Frame bluetoothFailed;singleTx.ui.render(bluetoothFailed);
  assert(memcmp(bluetoothReady.pixels+175*25,bluetoothFailed.pixels+175*25,13*25));
  single.outcome = Outcome::Rejected;
  singleTx.ui.setSnapshot(single);Frame cueFailed;singleTx.ui.render(cueFailed);
  assert(memcmp(bluetoothFailed.pixels+188*25,cueFailed.pixels+188*25,12*25));
  single.outcome = Outcome::Unknown;
  singleTx.ui.setSnapshot(single);Frame cueUnconfirmed;singleTx.ui.render(cueUnconfirmed);
  assert(memcmp(cueFailed.pixels+188*25,cueUnconfirmed.pixels+188*25,12*25));
  Harness signal;Snapshot strength=roster(1);strength.role=Role::Rx;strcpy(strength.cueReceiverId,strength.receivers[0].deviceId);
  signal.ui.setSnapshot(strength);Frame strongSignal;signal.ui.render(strongSignal);
  strength.receivers[0].rssiDbm=-110;signal.ui.setSnapshot(strength);Frame weakSignal;signal.ui.render(weakSignal);
  assert(memcmp(strongSignal.pixels,weakSignal.pixels,Frame::Bytes));
  strength.role=Role::Tx;signal.ui.setSnapshot(strength);Frame txWeak;signal.ui.render(txWeak);
  strength.receivers[0].rssiDbm=-70;signal.ui.setSnapshot(strength);Frame txStrong;signal.ui.render(txStrong);
  assert(!memcmp(txWeak.pixels,txStrong.pixels,Frame::Bytes)); // TX bars never claim receiver feedback.
  strength.batteryPercent=42;signal.ui.setSnapshot(strength);Frame percentage;signal.ui.render(percentage);
  assert(memcmp(txStrong.pixels,percentage.pixels,Frame::Bytes));
  Harness cancel;cancel.resetChoice();cancel.level(true,true);assert(cancel.level(true,true,4000)==Action::None);cancel.level(false,false);cancel.level(false,false);assert(cancel.ui.view()==View::Home);
  Harness early;early.armReset();early.level(true,true);early.level(true,true);early.level(true,true,2999);assert(early.level(false,true,1)==Action::None);early.level(false,false);assert(early.level(false,false)==Action::None&&early.ui.view()==View::Home);
  Harness tiny;tiny.armReset();tiny.level(true,true);tiny.level(false,true,5);assert(tiny.ui.view()==View::Home);
  Harness confirm;confirm.armReset();confirm.level(true,true);confirm.level(true,true);assert(confirm.level(true,true,2999)==Action::None);assert(confirm.level(true,true,1)==Action::FactoryReset);assert(confirm.level(true,true,4000)==Action::None);
  Harness rollover;rollover.armReset();rollover.now=0xffffffe0;rollover.level(true,true,0);rollover.level(true,true);assert(rollover.level(true,true,3000)==Action::FactoryReset);
  Harness transition;transition.level(true,false);transition.level(true,false);Snapshot paused;paused.paused=true;transition.ui.setSnapshot(paused);paused.paused=false;transition.ui.setSnapshot(paused);transition.level(false,false);assert(transition.level(false,false)==Action::None);
  Harness window;Snapshot setup;setup.setup=Setup::Editing;setup.paused=true;window.ui.setSnapshot(setup);setup.setup=Setup::App;window.ui.setSnapshot(setup);assert(window.ui.view()==View::Setup&&window.ui.cuesPaused());
  Frame setupFrame;window.ui.render(setupFrame);assert(window.tap(0)==Action::CloseSetup&&window.ui.cuesPaused());Frame awaitingExit;window.ui.render(awaitingExit);assert(!memcmp(setupFrame.pixels,awaitingExit.pixels,Frame::Bytes));
  setup.setup=Setup::None;setup.paused=false;window.ui.setSnapshot(setup);assert(!window.ui.cuesPaused()&&window.tap(1)==Action::Next);

  Harness named;Snapshot pairing;pairing.setup=Setup::Pairing;strcpy(pairing.bluetoothName,"Clikka TX: John Board");named.ui.setSnapshot(pairing);
  Frame namedFrame;named.ui.render(namedFrame);strcpy(pairing.bluetoothName,"Clikka RX: John Board");named.ui.setSnapshot(pairing);
  Frame otherName;named.ui.render(otherName);assert(memcmp(namedFrame.pixels,otherName.pixels,Frame::Bytes)); // The advertised role is visible on the pairing screen.

  Snapshot links=roster();auto summary=summarizeReceivers(links);assert(summary.paired==3&&summary.connected==3&&summary.samples==3&&summary.averageRssiDbm==-74&&summary.averageBars==4);
  links.receivers[2].state=ReceiverState::Offline;summary=summarizeReceivers(links);assert(summary.connected==2&&summary.offline==1&&summary.samples==2&&summary.averageRssiDbm==-72&&summary.averageBars==4);
  links.receivers[2].state=ReceiverState::Connected;links.receivers[2].fresh=false;summary=summarizeReceivers(links);assert(summary.connected==2&&summary.unknown==1&&summary.samples==2);
  peer(links,3,ReceiverState::Connected,true,-10);links.receivers[3].paired=false;
  links.receivers[4]=links.receivers[0];links.receivers[4].rssiDbm=-1;
  summary=summarizeReceivers(links);assert(summary.paired==3&&summary.connected==2&&summary.averageRssiDbm==-72); // unpaired and duplicate slots excluded
  links.linkMonitoringAvailable=false;summary=summarizeReceivers(links);assert(summary.connected==0&&summary.unknown==3&&!summary.hasAverage);
  links.receiverRosterKnown=false;summary=summarizeReceivers(links);assert(!summary.rosterKnown&&summary.paired==0&&!summary.hasAverage);
  links=roster();links.receivers[0].rssiDbm=-300;summary=summarizeReceivers(links);assert(summary.connected==3&&summary.samples==2&&summary.averageRssiDbm==-76);
  Harness pager;Snapshot eight=roster(8);pager.ui.setSnapshot(eight);pager.radioStatus();assert(pager.ui.view()==View::Receivers);pager.tap(0);assert(pager.ui.selection()==1);pager.tap(0);assert(pager.ui.selection()==2);pager.tap(0);assert(pager.ui.selection()==0);assert(pager.tap(1)==Action::None&&pager.ui.view()==View::Menu);
  Harness quiet;Snapshot home=roster();quiet.ui.setSnapshot(home);Frame beforeCue;quiet.ui.render(beforeCue);strcpy(home.lastAction,"Next");home.outcome=Outcome::Unknown;quiet.ui.setSnapshot(home);Frame afterCue;quiet.ui.render(afterCue);assert(!memcmp(beforeCue.pixels,afterCue.pixels,Frame::Bytes)); // Cues do not redraw the device name screen.
  strcpy(home.deviceName,"John Board");quiet.ui.setSnapshot(home);Frame renamed;quiet.ui.render(renamed);assert(memcmp(beforeCue.pixels,renamed.pixels,Frame::Bytes));
  for(const char *name:{"John Board","Presenter","ABCDEFGHIJKLMNOPQRSTUVWX"," A  B ","A B C D E F G H I J K L","   "}) {
    strcpy(home.deviceName,name);quiet.ui.setSnapshot(home);Frame fitted;quiet.ui.render(fitted);
    for(unsigned y=36;y<200;++y)for(unsigned x=0;x<200;++x)
      if(fitted.pixels[y*25+x/8]&(128>>(x%8)))assert(x>=12&&x<188&&y>=44&&y<188);
  }

  Harness remote;Snapshot admin;admin.setup=Setup::App;admin.paused=true;admin.remote.operation=RemoteOperation::Apply;admin.remote.state=RemoteState::Pending;strcpy(admin.remote.deviceId,"aabbccdd0002");strcpy(admin.cueReceiverId,"aabbccdd0001");remote.ui.setSnapshot(admin);
  Frame pending;remote.ui.render(pending);admin.remote.state=RemoteState::Confirmed;remote.ui.setSnapshot(admin);Frame applied;remote.ui.render(applied);assert(memcmp(pending.pixels,applied.pixels,Frame::Bytes));
  admin.remote.state=RemoteState::Unknown;remote.ui.setSnapshot(admin);Frame unknown;remote.ui.render(unknown);admin.remote.state=RemoteState::Unreachable;remote.ui.setSnapshot(admin);Frame noReply;remote.ui.render(noReply);assert(!memcmp(unknown.pixels,noReply.pixels,Frame::Bytes));
  admin.remote.operation=RemoteOperation::Result;admin.remote.state=RemoteState::Confirmed;remote.ui.setSnapshot(admin);Frame absent;remote.ui.render(absent);admin.remote.resultApplied=true;remote.ui.setSnapshot(admin);Frame found;remote.ui.render(found);assert(memcmp(absent.pixels,found.pixels,Frame::Bytes));
  admin.remote.state=RemoteState::Cached;remote.ui.setSnapshot(admin);Frame cached;remote.ui.render(cached);admin.remote.resultApplied=false;remote.ui.setSnapshot(admin);Frame cachedAgain;remote.ui.render(cachedAgain);assert(!memcmp(cached.pixels,cachedAgain.pixels,Frame::Bytes));
  strcpy(admin.remote.deviceId,"aabbccdd0003");remote.ui.setSnapshot(admin);Frame target;remote.ui.render(target);assert(memcmp(cachedAgain.pixels,target.pixels,Frame::Bytes)&&!strcmp(admin.cueReceiverId,"aabbccdd0001"));
  Harness managed;Snapshot controlled;controlled.role=Role::Rx;controlled.setup=Setup::RemoteEditing;controlled.remote.editing=true;managed.ui.setSnapshot(controlled);assert(managed.tap(0)==Action::None&&managed.tap(1)==Action::None);managed.both();managed.ui.setSnapshot(controlled);assert(managed.ui.view()==View::Menu);managed.tap(0);managed.tap(0);managed.tap(1);assert(managed.ui.view()==View::ResetChoice);managed.tap(0);managed.tap(1);managed.ui.setSnapshot(controlled);managed.level(true,true);managed.level(true,true);assert(managed.level(true,true,3000)==Action::FactoryReset);
  Harness recovery;Snapshot broken;broken.recoveryRequired=true;recovery.ui.setSnapshot(broken);assert(recovery.ui.cuesPaused()&&recovery.tap(0)==Action::None&&recovery.tap(1)==Action::None);recovery.both();recovery.ui.setSnapshot(broken);recovery.tap(1);assert(recovery.ui.view()==View::ResetChoice&&recovery.ui.selection()==0);recovery.both();assert(recovery.ui.view()==View::Home);recovery.both();recovery.tap(1);recovery.tap(0);recovery.tap(1);recovery.ui.setSnapshot(broken);recovery.level(true,true);recovery.level(true,true);assert(recovery.level(true,true,3000)==Action::FactoryReset);
  Harness update;Snapshot updating;updating.update.state=ota_update::State::Checking;update.ui.setSnapshot(updating);assert(update.ui.view()==View::Updates&&update.ui.cuesPaused());assert(update.tap(0)==Action::None&&update.tap(1)==Action::None);updating.update.state=ota_update::State::Failed;update.ui.setSnapshot(updating);assert(update.tap(0)==Action::CheckUpdate&&update.tap(1)==Action::CloseUpdates);assert(update.ui.cuesPaused()); // core must close the actual update session
  struct Guarded{uint32_t a=0xdeadbeef;Frame f;uint32_t b=0xbeefdead;} guarded;home.role=Role::Rx;home.lastAction[0]=0;memset(home.deviceName,'X',sizeof(home.deviceName));quiet.ui.setSnapshot(home);quiet.ui.render(guarded.f);assert(guarded.a==0xdeadbeef&&guarded.b==0xbeefdead);

  if(argc>1){const char *dir=argv[1];Snapshot s;
    Snapshot cloudPair;cloudPair.cloudEnabled=true;cloudPair.wifiConnected=true;strcpy(cloudPair.cloudCode,"ABCD2345");picture(dir,"cloud-link",cloudPair);
    Harness cloudMenu;cloudPair.cloudCode[0]=0;cloudMenu.ui.setSnapshot(cloudPair);cloudMenu.both();cloudMenu.tap(0);cloudMenu.tap(0);cloudMenu.tap(1);save(dir,"cloud-pairing-waiting",cloudMenu.ui);
    strcpy(cloudPair.cloudCode,"ABCD2345");cloudMenu.ui.setSnapshot(cloudPair);save(dir,"cloud-pairing-code",cloudMenu.ui);
    cloudPair.cloudCode[0]=0;cloudPair.cloudLinked=true;cloudMenu.ui.setSnapshot(cloudPair);save(dir,"cloud-pairing-linked",cloudMenu.ui);
    Snapshot namedTx=roster();strcpy(namedTx.deviceName,"John Board");picture(dir,"tx-profile-name",namedTx);
    namedTx.route=Route::Direct;strcpy(namedTx.output,"osc_udp");picture(dir,"tx-profile-osc",namedTx);
    namedTx.wifiConnected=true;picture(dir,"tx-profile-osc-wifi",namedTx);
    for(const char *mode:{"ble_keyboard","ble_midi","udp","tcp"}) {
      strcpy(namedTx.output,mode);char file[48];snprintf(file,sizeof(file),"tx-mode-%s",mode);picture(dir,file,namedTx);
    }
    namedTx.wifiConnected=false;strcpy(namedTx.output,"osc_udp");
    strcpy(namedTx.deviceName,"ABCDEFGHIJKLMNOPQRSTUVWX");picture(dir,"tx-profile-long",namedTx);
    strcpy(namedTx.deviceName,"A B C D E F G H I J K L");picture(dir,"tx-profile-many-words",namedTx);
    picture(dir,"tx-unknown",s);s=roster(0);picture(dir,"tx-none",s);s=roster();picture(dir,"tx-home",s);picture(dir,"tx-all",s);
    s.receivers[2].state=ReceiverState::Offline;picture(dir,"tx-partial",s);s.receivers[2].state=ReceiverState::Connected;s.receivers[2].fresh=false;picture(dir,"tx-stale",s);
    for(auto &p:s.receivers) {
      if(p.paired)p.state=ReceiverState::Offline;
    }
    picture(dir,"tx-offline",s);s.linkMonitoringAvailable=false;picture(dir,"tx-unsupported",s);
    s=roster();s.battery=Battery::Low;s.batteryPercent=15;picture(dir,"tx-low",s);
    radio.role=Role::Tx;
    strcpy(radio.deviceName,"Stage A");
    radio.radioPairing=radio_pairing::State::Searching;picture(dir,"radio-search",radio);
    radio.radioPairing=radio_pairing::State::Compare;picture(dir,"radio-compare",radio);
    radio.radioPairing=radio_pairing::State::Waiting;picture(dir,"radio-waiting",radio);
    radio.radioPairing=radio_pairing::State::Saved;picture(dir,"radio-saved",radio);
    Harness menus;menus.ui.setSnapshot(roster());menus.both();for(unsigned i=0;i<7;++i){char name[32];snprintf(name,sizeof(name),"menu-%u",i);save(dir,name,menus.ui);menus.tap(0);}menus.tap(0);menus.tap(0);menus.tap(0);menus.tap(1);save(dir,"reset-cancel",menus.ui);menus.tap(0);save(dir,"reset-erase",menus.ui);menus.tap(1);save(dir,"reset-armed",menus.ui);
    Harness pages;pages.ui.setSnapshot(eight);pages.radioStatus();for(unsigned i=0;i<3;++i){char name[32];snprintf(name,sizeof(name),"receivers-%u",i);save(dir,name,pages.ui);pages.tap(0);}
    Harness mixed;Snapshot mixture=roster();mixture.receivers[1].state=ReceiverState::Offline;mixture.receivers[2].state=ReceiverState::Unknown;mixture.receivers[2].fresh=false;mixed.ui.setSnapshot(mixture);mixed.radioStatus();save(dir,"receivers-mixed",mixed.ui);
    Harness rxMenus;rxMenus.ui.setSnapshot(rx);rxMenus.both();for(unsigned i=0;i<6;++i){char name[32];snprintf(name,sizeof(name),"rx-menu-%u",i);save(dir,name,rxMenus.ui);rxMenus.tap(0);}
    for (auto role : {Role::Tx, Role::Rx}) {
      Harness light;
      Snapshot device = role == Role::Tx ? roster() : rx;
      device.backlight = true;
      light.ui.setSnapshot(device);
      light.both();
      for (unsigned i = 0; i < (role == Role::Tx ? 7u : 6u); ++i) {
        char name[32];
        snprintf(name, sizeof(name), "%smenu-on-%u", role == Role::Tx ? "" : "rx-", i);
        save(dir, name, light.ui);
        light.tap(0);
      }
    }
    Harness unavailable;unavailable.radioStatus();save(dir,"receivers-unknown",unavailable.ui);
    Harness empty;empty.ui.setSnapshot(roster(0));empty.radioStatus();save(dir,"receivers-none",empty.ui);
    s=Snapshot{};s.role=Role::Rx;picture(dir,"rx-home",s);s.outcome=Outcome::Submitted;strcpy(s.lastAction,"Next");picture(dir,"rx-submitted",s);
    Snapshot passive=roster(3);passive.role=Role::Rx;
    strcpy(passive.receivers[0].name,"Main stage");strcpy(passive.receivers[1].name,"Workshop slides");strcpy(passive.receivers[2].name,"Presentation");
    passive.receivers[0].lastSeenSeconds=1;passive.receivers[1].lastSeenSeconds=30;passive.receivers[2].lastSeenSeconds=10;
    strcpy(passive.deviceName,"John Board");strcpy(passive.cueReceiverId,passive.receivers[1].deviceId);picture(dir,"rx-listening",passive);
    Snapshot solo=passive;solo.receivers[1].fresh=false;solo.receivers[2].fresh=false;strcpy(solo.cueReceiverId,solo.receivers[0].deviceId);
    picture(dir,"rx-single",solo);
    strcpy(solo.receivers[0].name,"ABCDEFGHIJKLMNOPQRSTUVWX");picture(dir,"rx-single-long",solo);
    strcpy(solo.receivers[0].name,"A B C D E F G H I J K L M N O P");picture(dir,"rx-single-many-words",solo);
    passive.receivers[1].rssiDbm=-110;picture(dir,"rx-signal-weak",passive);
    passive.receivers[1].signalValid=false;picture(dir,"rx-signal-unknown",passive);
    Snapshot fullList=roster(8);fullList.role=Role::Rx;
    for(unsigned i=0;i<8;++i){snprintf(fullList.receivers[i].name,sizeof(fullList.receivers[i].name),"TX device %u",i+1);fullList.receivers[i].lastSeenSeconds=i*6;}
    strcpy(fullList.receivers[7].name,"123456789012345678901234");
    strcpy(fullList.cueReceiverId,fullList.receivers[7].deviceId);picture(dir,"rx-listening-eight",fullList);
    strcpy(fullList.cueReceiverId,fullList.receivers[4].deviceId);picture(dir,"rx-listening-five",fullList);
    s=Snapshot{};s.setup=Setup::Claim;strcpy(s.setupLine1,"DEMO - NOT A DEVICE CODE");strcpy(s.setupLine2,"------");picture(dir,"claim",s);s.setup=Setup::Pairing;strcpy(s.setupLine1,"Pair in computer Bluetooth");strcpy(s.setupLine2,"DEMO CODE");picture(dir,"pairing",s);s.setup=Setup::Editing;strcpy(s.setupLine1,"Apply or Cancel in app");picture(dir,"editing",s);
    Harness recoveryImage;recoveryImage.ui.setSnapshot(broken);save(dir,"recovery-home",recoveryImage.ui);recoveryImage.both();save(dir,"recovery-menu-0",recoveryImage.ui);recoveryImage.tap(0);save(dir,"recovery-menu-1",recoveryImage.ui);recoveryImage.tap(0);recoveryImage.tap(1);save(dir,"recovery-reset-cancel",recoveryImage.ui);recoveryImage.tap(0);save(dir,"recovery-reset-erase",recoveryImage.ui);recoveryImage.tap(1);save(dir,"recovery-reset-armed",recoveryImage.ui);
    const char *remoteNames[]={"pending","confirmed","unknown","unreachable","cached","editing","rejected"};
    const char *resultNames[]={"pending","found","unknown","unconfirmed","rejected","cached"};
    for(unsigned targetId=0;targetId<2;++targetId){Snapshot r;r.setup=Setup::App;r.paused=true;strcpy(r.cueReceiverId,"aabbccdd0001");strcpy(r.remote.deviceId,targetId?"aabbccdd0003":"aabbccdd0002");strcpy(r.remote.name,targetId?"Stage left":"Stage right");
      for(unsigned state=0;state<7;++state){r.remote.operation=state==3?RemoteOperation::Status:state==5?RemoteOperation::Begin:RemoteOperation::Apply;r.remote.state=state==0?RemoteState::Pending:state==2?RemoteState::Unknown:state==3?RemoteState::Unreachable:state==4?RemoteState::Cached:state==6?RemoteState::Rejected:RemoteState::Confirmed;r.remote.editing=state==5;char name[48];snprintf(name,sizeof(name),"remote-%s-%s",targetId?"left":"right",remoteNames[state]);picture(dir,name,r);}
      for(unsigned state=0;state<6;++state){r.remote.operation=RemoteOperation::Result;r.remote.editing=false;r.remote.resultApplied=state==1;r.remote.state=state==0?RemoteState::Pending:state==3?RemoteState::Unknown:state==4?RemoteState::Rejected:state==5?RemoteState::Cached:RemoteState::Confirmed;char name[48];snprintf(name,sizeof(name),"result-%s-%s",targetId?"left":"right",resultNames[state]);picture(dir,name,r);}
    }
    controlled.remote.editing=true;strcpy(controlled.remote.deviceId,"aabbccdd0010");strcpy(controlled.remote.name,"Presenter TX");picture(dir,"rx-managed",controlled);
    const ota_update::State states[]={ota_update::State::Idle,ota_update::State::Checking,ota_update::State::Available,ota_update::State::Current,ota_update::State::Installing,ota_update::State::Restarting,ota_update::State::Failed};
    const char *stateNames[]={"idle","checking","available","current","installing","restarting","failed"};
    for(unsigned i=0;i<7;++i){Snapshot u;u.update.state=states[i];strcpy(u.update.version,"0.2.0-demo.1");strcpy(u.update.detail,"Review scenario only");char name[32];snprintf(name,sizeof(name),"update-%s",stateNames[i]);picture(dir,name,u);}
  }
  puts("UI tests passed: RX signal browsing and preset mismatch; legacy rendering checks: minimal Tx/menu, fresh paired-only RSSI/counts, paging, buttons/reset, remote receipts and physical recovery");
}
