comment --text:"Every command example from architecture.md, in one valid task"
input --name:orderId --type:string --required:true
input --name:maxRetries --type:number --default:3 --required:false
output --name:result --type:string
output --name:totalAmount --type:number
comment --text:"This section handles the login process"
set --name:url --type:string --value:"https://example.com"
set --name:counter --type:number --value:0
set --name:isActive --type:boolean --value:true
set --name:notepadWin --type:window --path:"C:\Windows\notepad.exe" --title:"*Notepad*"
set --name:items --type:list
set --name:config --type:dictionary
set --name:today --type:datetime --value:"now"
set --name:loginCred --type:credential --vault:"Production" --credential:"AdminLogin"
log --message:"Processing started" --level:info
log --message:"Value is: $myVar$" --level:debug
messagebox --title:"Confirmation" --message:"Continue processing?" --buttons:yesno --output:userChoice
delay --seconds:5
delay --milliseconds:500
if --condition:$status$="active"
    log --message:"Status is active"
elseif --condition:$status$="pending"
    log --message:"Status is pending"
else
    log --message:"Unknown status"
endif
loop --type:range --from:1 --to:10 --step:1 --variable:i
    log --message:"Index: $i$"
endloop
loop --type:list --list:$myList$ --variable:item
    log --message:"Item: $item$"
endloop
loop --type:condition --condition:$counter$<100
    variable --action:increment --name:counter --by:1
endloop
loop --type:excelrows --session:Invoices --variable:row
    log --message:"Name: $row.Name$, Email: $row.Email$"
endloop
loop --type:eachfile --folder:"C:\Reports" --filter:"*.xlsx" --subfolder:true --variable:file
    log --message:"File: $file.Name$, Size: $file.Size$"
endloop
loop --type:eachfolder --folder:"C:\Projects" --subfolder:false --variable:folder
    log --message:"Folder: $folder.Name$"
endloop
loop --type:mail --server:"imap.gmail.com" --vault:"Mail" --credential:"Robot mailbox" --folder:INBOX --unread:true --subject:"Invoice" --hasattachments:true --max:50 --variable:msg --index:i
    mail --action:saveattachments --server:"imap.gmail.com" --vault:"Mail" --credential:"Robot mailbox" --id:$msg.Id$ --destination:"C:\Invoices" --filter:"*.pdf"
    mail --action:markread --server:"imap.gmail.com" --vault:"Mail" --credential:"Robot mailbox" --id:$msg.Id$
endloop
try
    capture --action:click --dompath:"//button[@id='submit']"
catch
    log --message:"Error occurred: $error.Message$" --level:error
    mail --action:send --smtp:"smtp.company.com" --port:587 --from:"bot@company.com" --to:"admin@company.com" --subject:"RPA Error" --body:$error.Message$
endtry
loop --type:range --from:1 --to:100 --variable:i
    if --condition:$i$=50
        break
    endif
endloop
loop --type:range --from:1 --to:10 --variable:i
    if --condition:$i$=5
        continue
    endif
    log --message:"Processing: $i$"
endloop
runtask --name:"ProcessOrder" --orderId:$currentOrder$ --customerName:$name$ --resultTo:taskResult --totalAmountTo:amount
browser --action:open --url:"https://example.com" --output:session
browser --action:navigate --url:"https://other.com"
browser --action:close
capture --action:click --dompath:"//button[@id='login']"
capture --action:settext --dompath:"//input[@name='email']" --value:"user@test.com"
capture --action:getproperty --dompath:"//h1" --property:text --output:pageTitle
capture --action:select --dompath:"//select[@id='country']" --value:"Turkey"
capture --action:exists --dompath:"//div[@class='error']" --output:hasError
wait --type:element --dompath:"//div[@id='loaded']" --timeout:30
wait --type:pageload --timeout:60
wait --type:url --value:"*dashboard*" --timeout:30
window --action:activate --window:$notepadWin$
window --action:wait --window:$notepadWin$ --timeout:30
window --action:exists --window:$notepadWin$ --output:isOpen
window --action:close --window:$notepadWin$
window --action:maximize --window:$notepadWin$
window --action:minimize --window:$notepadWin$
window --action:restore --window:$notepadWin$
window --action:resize --window:$notepadWin$ --width:800 --height:600
window --action:move --window:$notepadWin$ --x:100 --y:100
window --action:list --output:allWindows
desktop --action:click --window:$notepadWin$ --by:automationid --target:"btnSave"
desktop --action:settext --window:$notepadWin$ --by:name --target:"Text Editor" --value:"Hello World"
desktop --action:getproperty --window:$notepadWin$ --by:automationid --target:"statusBar" --property:value --output:statusText
desktop --action:exists --window:$notepadWin$ --by:name --target:"Save" --output:saveExists
excel --action:open --file:"C:\data.xlsx" --session:Invoices --sheet:"Sheet1"
excel --action:readcell --session:Invoices --row:1 --col:2 --output:cellValue
excel --action:writecell --session:Invoices --row:1 --col:2 --value:"Updated"
excel --action:readrow --session:Invoices --row:1 --output:rowData
excel --action:writerow --session:Invoices --row:1 --data:$rowRecord$
excel --action:readcolumn --session:Invoices --col:"A" --output:colData
excel --action:readrange --session:Invoices --range:"A1:D10" --output:tableData
excel --action:writerange --session:Invoices --range:"A1" --data:$dataTable$
excel --action:deleterow --session:Invoices --row:5
excel --action:insertrow --session:Invoices --row:3 --data:$rowRecord$
excel --action:getrowcount --session:Invoices --output:rowCount
excel --action:getcolumncount --session:Invoices --output:colCount
excel --action:createsheet --session:Invoices --sheet:"NewSheet"
excel --action:deletesheet --session:Invoices --sheet:"OldSheet"
excel --action:activatesheet --session:Invoices --sheet:"Sheet2"
excel --action:getsheets --session:Invoices --output:sheetList
excel --action:save --session:Invoices
excel --action:saveas --session:Invoices --file:"C:\output.xlsx"
excel --action:close --session:Invoices
excel --action:open --file:"C:\Reports\Sales.xlsm" --session:Sales --engine:excel --visible:false
excel --action:refreshall --session:Sales
excel --action:runmacro --session:Sales --macro:"Module1.FormatReport" --args:"2026, 10" --output:macroResult
excel --action:autofit --session:Sales --range:"A:F"
excel --action:exportpdf --session:Sales --file:"C:\Reports\Sales.pdf" --scope:workbook
excel --action:close --session:Sales --save:true
datatable --action:join --name:orders --with:$customers$ --on:"CustomerId=Id" --type:left --output:ordersWithCustomers
datatable --action:distinct --name:applicants --columns:"Email" --output:uniqueApplicants
datatable --action:groupby --name:sales --columns:"Region, Month" --aggregates:"Total=sum(Amount), Orders=count(), Average=avg(Amount), Last=max(Date)" --output:summary
datatable --action:addcolumn --name:lines --column:Total --value:=$row.Price$ * $row.Qty$
datatable --action:lookup --name:rates --column:Currency --value:$invoice.Currency$ --return:Rate --default:1 --output:rate
datatable --action:aggregate --name:sales --function:sum --column:Amount --output:totalSales
xml --action:open --file:"C:\orders.xml" --session:Orders
xml --action:create --session:Report --root:"Report"
xml --action:getvalue --session:Orders --xpath:"/Orders/Order[1]/Total" --output:total
xml --action:setvalue --session:Orders --xpath:"/Orders/Order[1]/Status" --value:"Shipped"
xml --action:getattribute --session:Orders --xpath:"/Orders/Order[1]" --attribute:"id" --output:orderId
xml --action:setattribute --session:Orders --xpath:"/Orders/Order[1]" --attribute:"checked" --value:"true"
xml --action:removeattribute --session:Orders --xpath:"/Orders/Order[1]" --attribute:"checked"
xml --action:getnodes --session:Orders --xpath:"/Orders/Order" --output:orders
xml --action:count --session:Orders --xpath:"/Orders/Order" --output:orderCount
xml --action:addnode --session:Report --xpath:"/Report" --name:"Line" --value:$total$
xml --action:deletenode --session:Orders --xpath:"/Orders/Order[@cancelled='true']"
xml --action:getxml --session:Report --output:reportXml
xml --action:save --session:Orders
xml --action:saveas --session:Report --file:"C:\report.xml"
xml --action:close --session:Orders
variable --action:assign --name:strVar --value:"test"
variable --action:substring --name:strVar --start:0 --length:2 --output:res
variable --action:replace --name:strVar --old:"t" --new:"x" --output:res
variable --action:trim --name:strVar --output:res
variable --action:trimleft --name:strVar --output:res
variable --action:trimright --name:strVar --output:res
variable --action:uppercase --name:strVar --output:res
variable --action:lowercase --name:strVar --output:res
variable --action:length --name:strVar --output:res
variable --action:contains --name:strVar --value:"es" --output:res
variable --action:startswith --name:strVar --value:"te" --output:res
variable --action:endswith --name:strVar --value:"st" --output:res
variable --action:split --name:strVar --separator:"," --output:resList
variable --action:concat --name:strVar --value:"ing" --output:res
variable --action:padleft --name:strVar --totalwidth:10 --paddingchar:" " --output:res
variable --action:padright --name:strVar --totalwidth:10 --paddingchar:" " --output:res
variable --action:remove --name:strVar --start:0 --length:1 --output:res
variable --action:insert --name:strVar --index:1 --value:"a" --output:res
variable --action:format --name:strVar --format:"Value: {0}" --args:"123" --output:res
variable --action:regex --name:strVar --pattern:"[a-z]+" --output:resList
variable --action:regexreplace --name:strVar --pattern:"[0-9]" --replacement:"" --output:res
variable --action:regexmatch --name:strVar --pattern:"[a-z]+" --output:resBool
variable --action:assign --name:numVar --value:10
variable --action:increment --name:numVar --by:1
variable --action:decrement --name:numVar --by:1
variable --action:add --name:numVar --value:5 --output:res
variable --action:subtract --name:numVar --value:5 --output:res
variable --action:multiply --name:numVar --value:5 --output:res
variable --action:divide --name:numVar --value:5 --output:res
variable --action:modulo --name:numVar --value:3 --output:res
variable --action:round --name:numVar --decimals:2 --output:res
variable --action:abs --name:numVar --output:res
variable --action:min --name:numVar --value:5 --output:res
variable --action:max --name:numVar --value:15 --output:res
variable --action:random --min:1 --max:100 --output:res
variable --action:tostring --name:numVar --output:res
variable --action:assign --name:listVar --value:$otherList$
variable --action:add --name:listVar --value:"item"
variable --action:remove --name:listVar --value:"item"
variable --action:removeat --name:listVar --index:0
variable --action:clear --name:listVar
variable --action:count --name:listVar --output:res
variable --action:contains --name:listVar --value:"item" --output:resBool
variable --action:indexof --name:listVar --value:"item" --output:resNum
variable --action:sort --name:listVar
variable --action:reverse --name:listVar
variable --action:getat --name:listVar --index:0 --output:res
variable --action:setat --name:listVar --index:0 --value:"new"
variable --action:assign --name:dictVar --value:$otherDict$
variable --action:addkey --name:dictVar --key:"k1" --value:"v1"
variable --action:removekey --name:dictVar --key:"k1"
variable --action:getvalue --name:dictVar --key:"k1" --output:res
variable --action:containskey --name:dictVar --key:"k1" --output:resBool
variable --action:keys --name:dictVar --output:resList
variable --action:values --name:dictVar --output:resList
variable --action:count --name:dictVar --output:resNum
variable --action:clear --name:dictVar
variable --action:now --output:dtVar
variable --action:format --name:dtVar --format:"yyyy-MM-dd" --output:res
variable --action:adddays --name:dtVar --value:1 --output:res
variable --action:addhours --name:dtVar --value:1 --output:res
variable --action:addminutes --name:dtVar --value:1 --output:res
variable --action:addseconds --name:dtVar --value:1 --output:res
variable --action:addmonths --name:dtVar --value:1 --output:res
variable --action:addyears --name:dtVar --value:1 --output:res
variable --action:datediff --name:dtVar --value:$otherDt$ --output:resNum
variable --action:parse --value:"2023-01-01" --format:"yyyy-MM-dd" --output:dtVar
variable --action:getpart --name:dtVar --part:year --output:resNum
variable --action:assign --name:boolVar --value:true
variable --action:toggle --name:boolVar
variable --action:and --name:boolVar --value:false --output:res
variable --action:or --name:boolVar --value:true --output:res
variable --action:not --name:boolVar --output:res
variable --action:assign --name:dtVar --value:$otherDt$
variable --action:addrow --name:dtVar --value:$rowRecord$
variable --action:removerow --name:dtVar --index:0
variable --action:getrow --name:dtVar --index:0 --output:rowRecord
variable --action:rowcount --name:dtVar --output:resNum
variable --action:columncount --name:dtVar --output:resNum
variable --action:filter --name:dtVar --column:"Age" --operator:">" --value:18 --output:filteredDt
variable --action:sort --name:dtVar --column:"Name" --ascending:true
file --action:copy --source:"C:\a.txt" --destination:"C:\backup\a.txt" --overwrite:true
file --action:move --source:"C:\a.txt" --destination:"D:\archive\a.txt" --overwrite:true
file --action:rename --path:"C:\a.txt" --newname:"b.txt"
file --action:delete --path:"C:\a.txt"
file --action:exists --path:"C:\a.txt" --output:fileExists
file --action:read --path:"C:\data.txt" --encoding:"utf-8" --output:content
file --action:write --path:"C:\output.txt" --content:$result$ --encoding:"utf-8" --mode:overwrite
file --action:append --path:"C:\log.txt" --content:"New line of text"
file --action:getinfo --path:"C:\a.txt" --output:fileInfo
file --action:wait --path:"C:\incoming\report.csv" --timeout:60
folder --action:create --path:"C:\NewFolder"
folder --action:copy --source:"C:\Source" --destination:"D:\Backup\Source"
folder --action:move --source:"C:\Source" --destination:"D:\Archive\Source"
folder --action:rename --path:"C:\OldName" --newname:"NewName"
folder --action:delete --path:"C:\TempFolder" --force:true
folder --action:exists --path:"C:\Reports" --output:folderExists
folder --action:getinfo --path:"C:\Reports" --output:folderInfo
folder --action:listfiles --path:"C:\Reports" --filter:"*.pdf" --subfolder:false --output:fileList
folder --action:listfolders --path:"C:\Projects" --output:folderList
folder --action:empty --path:"C:\Temp"
database --action:connect --provider:sqlserver --connectionstring:"Server=...;Database=...;" --session:Crm
database --action:query --session:Crm --query:"SELECT * FROM Users WHERE Status=@status" --params:"status=active" --output:resultTable
database --action:execute --session:Crm --query:"UPDATE Users SET Status=@status WHERE Id=@id" --params:"status=inactive,id=5" --output:affectedRows
database --action:callprocedure --session:Crm --procedure:"sp_ProcessOrder" --params:"orderId=123" --output:procResult
database --action:disconnect --session:Crm
mail --action:send --smtp:"smtp.gmail.com" --port:587 --ssl:true --from:"bot@company.com" --to:"admin@company.com" --cc:"manager@company.com" --subject:"RPA Report" --body:$reportContent$ --bodytype:html --attachment:"C:\report.pdf" --credential:$mailCred$
restapi --action:get --url:"https://api.example.com/users" --headers:"Content-Type=application/json,Authorization=Bearer $token$" --output:response
restapi --action:post --url:"https://api.example.com/users" --headers:"Content-Type=application/json" --body:$jsonBody$ --output:response
restapi --action:put --url:"https://api.example.com/users/1" --headers:"Content-Type=application/json" --body:$updateData$ --output:response
restapi --action:delete --url:"https://api.example.com/users/1" --headers:"Authorization=Bearer $token$" --output:response
restapi --action:patch --url:"https://api.example.com/users/1" --headers:"Content-Type=application/json" --body:$patchData$ --output:response
restapi --action:post --url:"https://api.example.com/upload" --bodytype:formdata --file:"C:\report.pdf" --output:response
restapi --action:post --url:"https://secure-api.com/data" --credential:$apiCred$ --authtype:basic --body:$payload$ --output:response
run --program:"C:\tools\converter.exe" --arguments:"--input file.csv --output file.xlsx" --workingdir:"C:\tools" --waitforexit:true --timeout:120 --output:exitCode
run --program:"cmd" --arguments:"/c dir C:\" --output:cmdOutput
run --program:"powershell" --arguments:"-Command Get-Process" --output:psOutput
sendkeys --window:$notepadWin$ --keys:"Hello World[ENTER]"
sendkeys --window:$notepadWin$ --keys:"[CTRL+A][DELETE]$name$[TAB][F2]" --interval:50 --activate:false
logtofile --file:"C:\Logs\run.log" --text:"Order $orderId$ processed" --timestamp:true --append:true
logtofile --file:"C:\Logs\summary.txt" --text:"Done" --timestamp:true --timestampformat:"dd.MM.yyyy HH:mm" --append:false
browser --action:open --url:"https://example.com" --browser:chrome --headless:true --output:chromeSession
browser --action:open --browser:firefox
browser --action:open --url:"https://shop.example.com" --browser:edge --output:shop
browser --action:open --url:"https://erp.local" --output:erp
capture --browser:$shop$ --action:gettext --dompath:"#price" --output:price
capture --browser:$erp$ --action:settext --dompath:"#amount" --value:$price$
wait --browser:$erp$ --type:element --dompath:"//button[.='Save']"
browser --browser:$shop$ --action:close
